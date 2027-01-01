'use client';
// Dynamic tax labels + waiter app granular controls v2
import React, { useState, useEffect, useRef, useMemo, Suspense } from 'react';
import { getApiBase } from '@/lib/apiBase';
import { setLoginMode, setStaffPinConfig, isStaffPinMode } from '@/lib/localServer';
import { createPortal } from 'react-dom';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import apiClient from '../../../lib/api';
import StaffPerksSettings from '../../../components/staffPerks/StaffPerksSettings';
import StaffActivityPanel from '../../../components/staff/StaffActivityPanel';
import CashShortExtra from '../../../components/staff/CashShortExtra';
import { useStaffSort, SortableTh, StaffSortFilterBar } from '../../../components/staff/StaffSortControls';
import CalendarSettingsPanel from '../../../components/calendar/CalendarSettingsPanel';
import { useCurrency } from '../../../contexts/CurrencyContext';
import AdditionalChargesSettings from '../../../components/AdditionalChargesSettings';
import StaffDocuments from '../../../components/StaffDocuments';
import StaffProfile from '../../../components/StaffProfile';
import StaffIdDocuments from '../../../components/StaffIdDocuments';

// Staff list: what ID / licence is on file (Staff Details → ID & licence). Nothing when none.
function StaffIdBadges({ summary }) {
  if (!summary || !summary.count) return null;
  const chip = (text, bg, fg, title) => <span title={title} style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 6, background: bg, color: fg, whiteSpace: 'nowrap' }}>{text}</span>;
  return (
    <span style={{ display: 'inline-flex', gap: 4 }}>
      {summary.hasIdentity && chip('ID ✓', '#ecfdf5', '#047857', 'Identity document on file')}
      {summary.hasLicence && chip('Licence ✓', '#eff6ff', '#1d4ed8', 'Driving licence on file')}
      {summary.expired ? chip('Expired', '#fee2e2', '#b91c1c', 'A document has expired') : (summary.expiringSoon ? chip('Expiring', '#fef3c7', '#92400e', 'A document expires within 30 days') : null)}
    </span>
  );
}
import WhatsAppOrderingTab from '../../../components/WhatsAppOrderingTab';
import PaymentGatewaysPanel from '../../../components/PaymentGatewaysPanel';
import { t, getCurrentLanguage, setLanguage, getAvailableLanguages } from '../../../lib/i18n';
import NativePrinterSettings from '../../../components/NativePrinterSettings';
import TerminalNumberSetting from '../../../components/TerminalNumberSetting';
import { isWeb, isTauri, isElectron } from '../../../utils/platform';
import { isAutoUpdateEnabled, setAutoUpdateEnabled, checkForUpdates, getAppVersion, restartApp } from '../../../utils/autoUpdater';
import { 
  FaStore, 
  FaUsers, 
  FaPlus, 
  FaEdit, 
  FaTrash, 
  FaEye, 
  FaEyeSlash,
  FaSearch,
  FaUserCheck,
  FaUserTimes,
  FaCalendarAlt,
  FaPhone,
  FaMapMarkerAlt,
  FaEnvelope,
  FaShieldAlt,
  FaCrown,
  FaUserShield,
  FaUtensils,
  FaArrowRight,
  FaKey,
  FaIdBadge,
  FaCopy,
  FaUserCog,
  FaUserPlus,
  FaCheck,
  FaCheckCircle,
  FaTimes,
  FaPercentage,
  FaSave,
  FaSpinner,
  FaClock,
  FaGoogle,
  FaReceipt,
  FaGlobe,
  FaDesktop,
  FaPrint,
  FaDownload,
  FaWindows,
  FaApple,
  FaMoneyBillWave,
  FaChevronDown,
  FaToggleOn,
  FaToggleOff,
  FaSlidersH,
  FaCreditCard,
  FaTag,
  FaCashRegister,
  FaClipboardList,
  FaFire,
  FaChair,
  FaBoxes,
  FaRobot,
  FaBuilding,
  FaFileInvoice,
  FaLayerGroup,
  FaHandHoldingUsd,
  FaConciergeBell,
  FaDivide,
  FaGift,
  FaStar,
  FaBan,
  FaUndo,
  FaLock,
  FaMobileAlt,
  FaDatabase,
  FaNetworkWired,
  FaCloudUploadAlt,
  FaImage,
  FaTicketAlt,
  FaTh,
  FaList,
  FaParking,
  FaCalendarCheck,
  FaDoorOpen,
  FaBell,
  FaCommentDots,
  FaWhatsapp,
  FaQrcode,
  FaLink,
  FaTruck,
  FaAndroid,
  FaMicrosoft
} from 'react-icons/fa';
// ShiftScheduling moved to /shifts page df
import dynamic from 'next/dynamic';
import GoogleReviews from '../../../components/GoogleReviews';
import KitchenDisplaySettings from '../../../components/KitchenDisplaySettings';
import OfflineDataTab from '../../../components/OfflineDataTab';
import TerminalsTab from '../../../components/lan/TerminalsTab';
import WhatsAppTab from '../../../components/WhatsAppTab';
import EcrTerminalSettings from '../../../components/EcrTerminalSettings';
import D365Settings from '../../../components/D365Settings';
import BulkStaffUpload from '../../../components/BulkStaffUpload';
import { useNotification } from '../../../components/Notification';

// Reusable confirmation modal to replace native confirm() ff
const ConfirmModal = ({ open, title, message, onConfirm, onCancel, confirmText = 'Delete', confirmColor = '#dc2626' }) => {
  if (!open) return null;
  return createPortal(
    <div style={{ position:'fixed', inset:0, zIndex:10010, display:'flex', alignItems:'center', justifyContent:'center', backgroundColor:'rgba(0,0,0,0.5)' }} onClick={onCancel}>
      <div style={{ background:'#fff', borderRadius:'16px', padding:'28px', maxWidth:'420px', width:'90%', boxShadow:'0 20px 60px rgba(0,0,0,0.3)' }} onClick={e => e.stopPropagation()}>
        <div style={{ display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:'16px' }}>
          <h3 style={{ margin:0, fontSize:'17px', fontWeight:700, color:'#111' }}>{title || 'Confirm'}</h3>
          <button onClick={onCancel} style={{ background:'none', border:'none', cursor:'pointer', padding:'4px', color:'#6b7280', fontSize:'18px', lineHeight:1 }}>&times;</button>
        </div>
        <p style={{ margin:'0 0 24px', fontSize:'14px', color:'#4b5563', lineHeight:1.5 }}>{message}</p>
        <div style={{ display:'flex', gap:'12px', justifyContent:'flex-end' }}>
          <button onClick={onCancel} style={{ padding:'9px 20px', borderRadius:'8px', border:'1px solid #d1d5db', background:'#fff', fontSize:'13px', fontWeight:600, cursor:'pointer', color:'#374151' }}>Cancel</button>
          <button onClick={onConfirm} style={{ padding:'9px 20px', borderRadius:'8px', border:'none', background:confirmColor, color:'#fff', fontSize:'13px', fontWeight:600, cursor:'pointer' }}>{confirmText}</button>
        </div>
      </div>
    </div>,
    document.body
  );
};

const OffersManagement = dynamic(() => import('../offers/page'), { ssr: false });
const CustomerAppSettings = dynamic(() => import('../customer-app/page'), { ssr: false });
import { getAllCountriesWithCurrency, getCurrencyByCountryCode } from '../../../lib/currencyData';
import { getTaxRegime, TAX_FREE_PRESET } from '../../../config/taxRegimes';
import EtimsSettings from '../../../components/EtimsSettings';
import { FEATURE_OPS, OP_LABELS, ADMIN_TAB_LABELS, ADMIN_TAB_ID_TO_KEY, resolveFeaturePermissions } from '@/lib/permissions';
import { PAGE_ACCESS_CONFIG, withDefaultOnAccess, getEffectivePageAccess } from '@/lib/pageAccessConfig';
import { getPrintFontSizes, getPrintFontFamily, PRINT_FONTS, getContentWidthRange } from '../../../utils/printFontSizes';
import { KOT_TEMPLATE_LIST, BILL_TEMPLATE_LIST, renderKOT, renderBill } from '../../../utils/printTemplates/index';
import { splitIndiaGst } from '../../../utils/printTemplates/helpers';
import StaffAccessSettings from '../../../components/admin/StaffAccessSettings';
import { settingsPatch, applySettingsPatch } from '../../../utils/settingsPatch';
import AlsoWorksAs from '../../../components/staff/AlsoWorksAs';
import RolesSettings from '../../../components/admin/RolesSettings';
import TaxInvoiceNumberCard from '../../../components/admin/TaxInvoiceNumberCard';
import { normOT, ruleForOrderType, newOrderTypeRule, isOrderTypeRule } from '../../../utils/orderTypePrices';

// Reusable shimmer skeleton for tab content while restaurants load
const AdminTabSkeleton = ({ variant = 'single' }) => (
  <div>
    <style>{`
      @keyframes adminShimmer { 0% { background-position: -400px 0; } 100% { background-position: 400px 0; } }
      .admin-skeleton { background: linear-gradient(90deg, #f1f5f9 25%, #e2e8f0 50%, #f1f5f9 75%); background-size: 400px 100%; animation: adminShimmer 1.5s infinite; border-radius: 8px; }
    `}</style>
    {/* Title skeleton */}
    <div style={{ marginBottom: '24px' }}>
      <div className="admin-skeleton" style={{ width: '180px', height: '20px', marginBottom: '8px' }} />
      <div className="admin-skeleton" style={{ width: '300px', height: '13px' }} />
    </div>
    {/* Restaurant buttons skeleton */}
    <div style={{ marginBottom: '24px' }}>
      <div className="admin-skeleton" style={{ width: '110px', height: '14px', marginBottom: '10px' }} />
      <div style={{ display: 'flex', gap: '8px' }}>
        {[1, 2, 3].map(i => <div key={i} className="admin-skeleton" style={{ width: '90px', height: '34px', borderRadius: '8px' }} />)}
      </div>
    </div>
    {/* Content skeleton */}
    {variant === 'two-panel' ? (
      <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap' }}>
        {[1, 2].map(i => (
          <div key={i} style={{ flex: 1, minWidth: '280px', padding: '20px', backgroundColor: '#fff', borderRadius: '14px', border: '1px solid #e5e7eb' }}>
            <div className="admin-skeleton" style={{ width: '120px', height: '16px', marginBottom: '8px' }} />
            <div className="admin-skeleton" style={{ width: '200px', height: '12px', marginBottom: '20px' }} />
            <div className="admin-skeleton" style={{ width: '100%', height: '44px', marginBottom: '12px' }} />
            <div className="admin-skeleton" style={{ width: '100%', height: '44px', marginBottom: '12px' }} />
            <div className="admin-skeleton" style={{ width: '100%', height: '44px' }} />
          </div>
        ))}
      </div>
    ) : (
      <div>
        <div className="admin-skeleton" style={{ width: '100%', height: '50px', marginBottom: '12px' }} />
        <div className="admin-skeleton" style={{ width: '100%', height: '50px', marginBottom: '12px' }} />
        <div className="admin-skeleton" style={{ width: '100%', height: '50px', marginBottom: '12px' }} />
        <div className="admin-skeleton" style={{ width: '60%', height: '50px' }} />
      </div>
    )}
  </div>
);

// Tax & Business Identity Combined Component
const TaxAndBusinessIdentity = ({ restaurants, selectedRestaurant, setSelectedRestaurant, initialLoading, currentUserRole, roleOptions }) => {
  const { showSuccess, showError, NotificationContainer: TaxNotifications } = useNotification();
  // Built-in roles + this restaurant's own staff roles (biller, director …) — custom roles couldn't be
  // picked for "Who can apply manual discounts?" (MFC).
  const allRoles = Array.isArray(roleOptions) && roleOptions.length ? roleOptions : ['owner', 'manager', 'admin', 'waiter', 'cashier', 'employee'];
  // Discount WhatsApp-OTP approval settings are owner/admin-only (the server enforces this too).
  const canManageDiscountOtp = ['owner', 'admin'].includes(String(currentUserRole || '').toLowerCase());
  const currencySymbol = selectedRestaurant?.currencySettings?.currencySymbol
    || getCurrencyByCountryCode(selectedRestaurant?.currencySettings?.countryCode || selectedRestaurant?.countryCode || 'IN')?.currencySymbol
    || '';
  const taxLabel = selectedRestaurant?.currencySettings?.taxLabel || getCurrencyByCountryCode(selectedRestaurant?.currencySettings?.countryCode || 'IN')?.taxLabel || 'Tax';
  // --- Tax state ---
  const [taxSettings, setTaxSettings] = useState({
    enabled: false,
    taxes: [],
    defaultTaxRate: 0,
    taxGroups: [],
    additionalCharges: [],
    taxComplianceAccepted: false,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingGroup, setEditingGroup] = useState(null);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupTaxes, setNewGroupTaxes] = useState([]);
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [categories, setCategories] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [showItemPicker, setShowItemPicker] = useState(null);
  const [showTaxInclusiveItemPicker, setShowTaxInclusiveItemPicker] = useState(false);

  // --- Business Identity state ---
  const [biSettings, setBiSettings] = useState({
    legalBusinessName: '', gstin: '', fssai: '', address: '',
    showLegalNameOnInvoice: false, showGstOnInvoice: false, showFssaiOnInvoice: false,
    vatNumber: '', taxId: '', businessRegistrationNumber: '',
    showTaxIdOnInvoice: false,
  });
  const [biLoading, setBiLoading] = useState(true);
  const [biSaving, setBiSaving] = useState(false);
  const [biMessage, setBiMessage] = useState(null);
  const [countryCode, setCountryCode] = useState('IN');

  const restaurantId = selectedRestaurant?.id;
  // Tax settings exactly as last loaded from / saved to the server. Saves send only what changed
  // against this (settingsPatch), so a stale page never puts back values changed elsewhere.
  // null = not loaded (save is blocked so the empty defaults can never overwrite real settings).
  const taxBaseRef = useRef(null);
  // Legacy taxes saved without an `id` make the new backend reject a full-body save (400) —
  // give them a stable generated id: tax_<name-slug>_<rate>, made unique within the list.
  // Deterministic, so the loaded baseline and a fresh copy get the same ids (no false diffs).
  const withTaxIds = (taxes) => {
    const used = new Set(taxes.map(t => t && t.id).filter(Boolean).map(String));
    return taxes.map(t => {
      if (!t || typeof t !== 'object' || t.id) return t;
      const slug = String(t.name || 'tax').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'tax';
      const base = `tax_${slug}_${String(Number(t.rate) || 0).replace('.', '_')}`;
      let id = base, n = 2;
      while (used.has(id)) id = `${base}_${n++}`;
      used.add(id);
      return { ...t, id };
    });
  };
  const normalizeTaxSettings = (ts) => ({
    ...ts,
    taxes: Array.isArray(ts?.taxes) ? withTaxIds(ts.taxes) : [],
    taxGroups: Array.isArray(ts?.taxGroups) ? ts.taxGroups : [],
    additionalCharges: Array.isArray(ts?.additionalCharges) ? ts.additionalCharges : [],
  });
  // In-page confirm (the page avoids native confirm()).
  const [taxConfirm, setTaxConfirm] = useState({ open: false, title: '', message: '', confirmText: 'Delete', onConfirm: null });
  const closeTaxConfirm = () => setTaxConfirm(prev => ({ ...prev, open: false }));

  // Load tax settings
  const loadTaxSettings = async (rid) => {
    if (!rid) return;
    setLoading(true);
    taxBaseRef.current = null;
    // Always read fresh when the tab opens — the GET is cached for 30 min, and a save built on a
    // stale copy would diff against the wrong baseline.
    apiClient.invalidateCache(`/api/admin/tax/${rid}`);
    try {
      const [taxRes, catsRes, menuRes] = await Promise.all([
        apiClient.getTaxSettings(rid),
        apiClient.getCategories(rid).catch(() => ({ categories: [] })),
        apiClient.getMenu(rid).catch(() => ({ menuItems: [] })),
      ]);
      if (taxRes.success) {
        const loaded = normalizeTaxSettings(taxRes.taxSettings || {});
        taxBaseRef.current = loaded;
        setTaxSettings(loaded);
      }
      setCategories(catsRes?.categories || []);
      setMenuItems(menuRes?.menuItems || []);
    } catch (error) {
      console.error('Error loading tax settings:', error);
    } finally { setLoading(false); }
  };

  // Load business identity
  const loadBusinessSettings = async (rid) => {
    if (!rid) return;
    setBiLoading(true);
    const cc = selectedRestaurant?.currencySettings?.countryCode || selectedRestaurant?.countryCode || 'IN';
    setCountryCode(cc);
    try {
      const res = await apiClient.getBusinessSettings(rid);
      if (res?.businessSettings) setBiSettings(s => ({ ...s, ...res.businessSettings }));
    } catch {} finally { setBiLoading(false); }
  };

  useEffect(() => {
    if (restaurantId) {
      loadTaxSettings(restaurantId);
      loadBusinessSettings(restaurantId);
    }
  }, [restaurantId]);

  // Tax save
  // `override` (optional): save this tax-settings object instead of the current state (used when
  // a group must be persisted before a category is pointed at it).
  const saveTaxSettings = async (override, { silent = false, adoptState = true } = {}) => {
    if (!restaurantId) return false;
    if (!taxBaseRef.current) {
      showError('Tax settings are not loaded yet — please reload the page and try again.');
      return false;
    }
    const current = (override && typeof override === 'object' && !override.nativeEvent) ? override : taxSettings;
    setSaving(true);
    try {
      // The backend rejects the whole save with 400 unless `taxes` is an array.
      // A restaurant with tax disabled / never configured can have taxes === undefined,
      // which would make EVERY save here fail — including the Discount Settings
      // (e.g. adding "cashier" to who-can-apply-discounts). Guarantee arrays so
      // discountSettings always persists regardless of tax configuration.
      const payload = normalizeTaxSettings(current);
      // Deleting the LAST tax must mean "no tax": with `taxes` empty the server (and the POS)
      // fall back to defaultTaxRate, so that is zeroed too.
      if (payload.taxes.length === 0 && (taxBaseRef.current.taxes || []).length > 0 && Number(payload.defaultTaxRate) !== 0) {
        payload.defaultTaxRate = 0;
      }
      // What this page changed since the settings were loaded (nested diff; arrays whole).
      const changes = settingsPatch(taxBaseRef.current, payload);
      if (!changes) {
        if (!silent) showSuccess('No changes to save');
        return true;
      }
      // Apply those changes onto a FRESH server copy and send the FULL object: keeps changes made
      // elsewhere since the page loaded, and works on old backends (local-server hubs) whose PUT
      // needs `taxes` and replaces the whole object, as well as on new ones (deep-merge).
      apiClient.invalidateCache(`/api/admin/tax/${restaurantId}`);
      const freshRes = await apiClient.getTaxSettings(restaurantId);
      if (!freshRes?.success) throw new Error('Could not read the latest tax settings');
      const merged = normalizeTaxSettings(applySettingsPatch(normalizeTaxSettings(freshRes.taxSettings || {}), changes.patch, payload));
      const response = await apiClient.updateTaxSettings(restaurantId, merged);
      if (response.success) {
        // Adopt the server's copy as the new baseline (and state) when it returns the full
        // object; otherwise what we just saved is the baseline.
        const serverTs = response.taxSettings;
        const saved = (serverTs && typeof serverTs === 'object' && Array.isArray(serverTs.taxes))
          ? normalizeTaxSettings(serverTs) : merged;
        taxBaseRef.current = saved;
        if (adoptState) setTaxSettings(saved);
        if (!silent) showSuccess('Tax settings saved successfully!');
        return true;
      }
      return false;
    } catch (error) {
      console.error('Error saving tax settings:', error);
      showError('Error saving tax settings');
      return false;
    } finally { setSaving(false); }
  };

  // Business identity save
  const handleBiSave = async () => {
    setBiSaving(true);
    setBiMessage(null);
    try {
      if (biSettings.gstin && countryCode === 'IN') {
        const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
        if (!gstinRegex.test(biSettings.gstin.toUpperCase())) {
          setBiMessage({ type: 'error', text: 'Invalid GSTIN format. Must be 15 characters (e.g., 29ABCDE1234F1Z5)' });
          setBiSaving(false);
          return;
        }
      }
      if (biSettings.fssai && countryCode === 'IN') {
        if (!/^[0-9]{14}$/.test(biSettings.fssai)) {
          setBiMessage({ type: 'error', text: 'Invalid FSSAI number. Must be exactly 14 digits.' });
          setBiSaving(false);
          return;
        }
      }
      await apiClient.updateBusinessSettings(restaurantId, biSettings);
      showSuccess('Business identity saved successfully!');
      setBiMessage({ type: 'success', text: 'Business identity saved!' });
      setTimeout(() => setBiMessage(null), 3000);
    } catch (err) {
      setBiMessage({ type: 'error', text: err.message || 'Failed to save' });
    } finally { setBiSaving(false); }
  };

  // Tax CRUD helpers
  const addTax = () => {
    setTaxSettings(prev => ({ ...prev, taxes: [...prev.taxes, { id: `tax_${Date.now()}`, name: 'New Tax', rate: 0, enabled: true, type: 'percentage' }] }));
  };
  // Apply a country's suggested tax setup — REPLACES the taxes list + inclusive
  // default. Only ever runs on an explicit button click (never on load), so a
  // store's saved settings are untouched until the owner chooses this.
  const applyTaxRegime = (regime) => {
    if (!regime) return;
    setTaxSettings(prev => ({
      ...prev,
      enabled: true,
      taxInclusivePricing: !!regime.inclusiveDefault,
      taxes: (regime.taxes || []).map((t, i) => ({ id: `tax_${Date.now()}_${i}`, name: t.name, rate: t.rate, enabled: true, type: 'percentage', ...(t.reportToEtims != null ? { reportToEtims: t.reportToEtims } : {}) })),
    }));
  };
  // Quick-add a tax at a slab rate (ADDS — does not replace existing taxes).
  const addTaxAtRate = (rate) => {
    setTaxSettings(prev => ({ ...prev, enabled: true, taxes: [...(prev.taxes || []), { id: `tax_${Date.now()}`, name: taxLabel, rate, enabled: true, type: 'percentage' }] }));
  };
  const updateTax = (index, field, value) => {
    setTaxSettings(prev => ({ ...prev, taxes: prev.taxes.map((tax, i) => i === index ? { ...tax, [field]: value } : tax) }));
  };
  const removeTax = (index) => {
    setTaxSettings(prev => ({ ...prev, taxes: prev.taxes.filter((_, i) => i !== index) }));
  };
  const toggleTaxEnabled = (index) => {
    setTaxSettings(prev => ({ ...prev, taxes: prev.taxes.map((tax, i) => i === index ? { ...tax, enabled: !tax.enabled } : tax) }));
  };
  // Order-type gating: empty/absent orderTypes = applies to ALL (today's default).
  // Use the store's ACTUAL order types (posSettings.orderTypes) so restricting a
  // tax never silently drops it on a custom order type the owner can't see here.
  const _otCanon = (x) => String(x || '').toLowerCase().replace(/[_\s]+/g, '-');
  const ORDER_TYPE_LABELS = (() => {
    const map = {};
    (Array.isArray(selectedRestaurant?.posSettings?.orderTypes) ? selectedRestaurant.posSettings.orderTypes : [])
      .forEach(t => { const id = _otCanon(t?.id); if (id) map[id] = t.label || t.id; });
    return map;
  })();
  const ALL_ORDER_TYPES = (() => {
    const ids = (Array.isArray(selectedRestaurant?.posSettings?.orderTypes) ? selectedRestaurant.posSettings.orderTypes : [])
      .filter(t => t && t.enabled !== false).map(t => _otCanon(t?.id)).filter(Boolean);
    return ids.length ? ids : ['dine-in', 'takeaway', 'delivery'];
  })();
  const otLabel = (id) => ORDER_TYPE_LABELS[id] || (id === 'dine-in' ? 'Dine-in' : id === 'takeaway' ? 'Takeaway' : id === 'delivery' ? 'Delivery' : id.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()));
  const toggleTaxOrderType = (index, type) => {
    setTaxSettings(prev => ({
      ...prev,
      taxes: prev.taxes.map((tax, i) => {
        if (i !== index) return tax;
        const current = (Array.isArray(tax.orderTypes) && tax.orderTypes.length > 0) ? tax.orderTypes : [...ALL_ORDER_TYPES];
        const has = current.includes(type);
        let next;
        if (has) { if (current.length <= 1) return tax; next = current.filter(t => t !== type); } // keep at least one
        else next = [...current, type];
        if (next.length === ALL_ORDER_TYPES.length) next = []; // all selected = store empty (= all)
        return { ...tax, orderTypes: next };
      }),
    }));
  };
  const addTaxGroup = () => {
    if (!newGroupName.trim()) return;
    const newGroup = { id: `tg_${Date.now()}`, name: newGroupName.trim(), taxes: newGroupTaxes.filter(t => t.name.trim() && t.rate > 0), alsoApplyGlobalTax: false };
    setTaxSettings(prev => ({ ...prev, taxGroups: [...(prev.taxGroups || []), newGroup] }));
    setNewGroupName(''); setNewGroupTaxes([]); setShowAddGroup(false);
  };
  const addTaxExemptGroup = () => {
    const exists = (taxSettings.taxGroups || []).some(g => g.id === 'tax-exempt');
    if (exists) return;
    setTaxSettings(prev => ({ ...prev, taxGroups: [...(prev.taxGroups || []), { id: 'tax-exempt', name: 'Tax Exempt', taxes: [] }] }));
  };
  const dropTaxGroupFromState = (groupId) => {
    setTaxSettings(prev => ({ ...prev, taxGroups: (prev.taxGroups || []).filter(g => g.id !== groupId) }));
  };
  // Removing a group that categories/items still point at (or the built-in Tax Exempt group)
  // changes how those items are taxed, so it needs an explicit confirm, and the references are
  // cleared so nothing is left pointing at a deleted group.
  const removeTaxGroup = (groupId) => {
    const group = (taxSettings.taxGroups || []).find(g => g.id === groupId);
    const usedCats = categories.filter(c => c.taxGroupId === groupId);
    const usedItems = menuItems.filter(i => i.taxGroupId === groupId);
    const isExempt = groupId === 'tax-exempt';
    if (!isExempt && usedCats.length === 0 && usedItems.length === 0) {
      dropTaxGroupFromState(groupId);
      return;
    }
    const parts = [];
    if (usedCats.length) parts.push(`${usedCats.length} categor${usedCats.length === 1 ? 'y' : 'ies'}`);
    if (usedItems.length) parts.push(`${usedItems.length} item${usedItems.length === 1 ? '' : 's'}`);
    const usage = parts.length
      ? ` It is used by ${parts.join(' and ')}; they will be unlinked and taxed with your default taxes instead.`
      : '';
    const exemptNote = isExempt ? ' Items marked Tax Exempt will start being charged tax.' : '';
    setTaxConfirm({
      open: true,
      title: `Remove "${group?.name || 'tax group'}"?`,
      message: `${usage}${exemptNote} Remember to click Save afterwards.`.trim(),
      confirmText: 'Remove',
      onConfirm: async () => {
        closeTaxConfirm();
        let failed = 0;
        for (const cat of usedCats) {
          try {
            await apiClient.updateCategory(selectedRestaurant.id, cat.id, { taxGroupId: null });
            setCategories(prev => prev.map(c => c.id === cat.id ? { ...c, taxGroupId: null } : c));
          } catch (_) { failed++; }
        }
        for (const item of usedItems) {
          try {
            await apiClient.updateMenuItem(item.id, { taxGroupId: null }, selectedRestaurant.id);
            setMenuItems(prev => prev.map(i => i.id === item.id ? { ...i, taxGroupId: null } : i));
          } catch (_) { failed++; }
        }
        if (failed > 0) {
          // Keep the group so nothing is left pointing at a deleted group; owner can retry.
          showError(`Could not unlink ${failed} categor${failed === 1 ? 'y/item' : 'ies/items'} — the tax was not removed. Please try again.`);
          return;
        }
        dropTaxGroupFromState(groupId);
      },
    });
  };
  const updateTaxGroup = (groupId, updatedGroup) => {
    setTaxSettings(prev => ({
      ...prev,
      taxGroups: (prev.taxGroups || []).map(g => {
        if (g.id !== groupId) return g;
        const next = { ...g, ...updatedGroup };
        // Renaming a group renames its tax line too (the bill prints the line's name). A single-line
        // group always follows the group name; in multi-line groups only lines that carried the old
        // group name are renamed.
        if (typeof updatedGroup?.name === 'string' && updatedGroup.name.trim() && updatedGroup.name !== g.name && Array.isArray(next.taxes)) {
          const newName = updatedGroup.name.trim();
          next.name = newName;
          next.taxes = next.taxes.length === 1
            ? [{ ...next.taxes[0], name: newName }]
            : next.taxes.map(t => (t?.name === g.name ? { ...t, name: newName } : t));
        }
        return next;
      }),
    }));
    setEditingGroup(null);
  };
  // A group added on this page exists only locally until Save. Pointing a category/item at it
  // before then would store a reference to a group the server doesn't know (the item would be
  // taxed with the default taxes). Persist JUST that group first (baseline + group, so other
  // unsaved edits on the page stay unsaved and are still sent by the next Save).
  const ensureTaxGroupSaved = async (groupId) => {
    if (!groupId) return true;
    const base = taxBaseRef.current;
    if (!base) { showError('Tax settings are not loaded yet — please reload the page and try again.'); return false; }
    if ((base.taxGroups || []).some(g => g.id === groupId)) return true;
    const group = (taxSettings.taxGroups || []).find(g => g.id === groupId);
    if (!group) return false;
    const ok = await saveTaxSettings({ ...base, taxGroups: [...(base.taxGroups || []), group] }, { silent: true, adoptState: false });
    if (!ok) showError('Could not save the new tax first — please click Save, then assign it.');
    return ok;
  };
  const toggleCategoryTaxGroup = async (catId, groupId) => {
    const cat = categories.find(c => c.id === catId);
    const newTaxGroupId = cat?.taxGroupId === groupId ? null : groupId;
    if (newTaxGroupId && !(await ensureTaxGroupSaved(newTaxGroupId))) return;
    try {
      await apiClient.updateCategory(selectedRestaurant.id, catId, { taxGroupId: newTaxGroupId });
      setCategories(prev => prev.map(c => c.id === catId ? { ...c, taxGroupId: newTaxGroupId } : c));
    } catch (error) { showError('Failed to update category tax group'); }
  };
  const setItemTaxGroup = async (itemId, groupId) => {
    if (groupId && !(await ensureTaxGroupSaved(groupId))) return;
    try {
      await apiClient.updateMenuItem(itemId, { taxGroupId: groupId || null }, selectedRestaurant.id);
      setMenuItems(prev => prev.map(item => item.id === itemId ? { ...item, taxGroupId: groupId || null } : item));
    } catch (error) { showError('Failed to update item tax group'); }
  };
  const setItemTaxInclusive = async (itemId, value) => {
    try {
      await apiClient.updateMenuItem(itemId, { taxInclusive: value }, selectedRestaurant.id);
      setMenuItems(prev => prev.map(item => item.id === itemId ? { ...item, taxInclusive: value } : item));
    } catch (error) { showError('Failed to update item'); }
  };

  const identityConfig = COUNTRY_IDENTITY_FIELDS[countryCode] || DEFAULT_IDENTITY_FIELDS;
  const inputStyle = { width: '100%', padding: '10px 14px', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', outline: 'none', boxSizing: 'border-box' };


  return (
    <div>
      <TaxNotifications />
      <ConfirmModal open={taxConfirm.open} title={taxConfirm.title} message={taxConfirm.message} confirmText={taxConfirm.confirmText} onConfirm={taxConfirm.onConfirm} onCancel={closeTaxConfirm} />

      {/* Kenya KRA eTIMS — shown ONLY for Kenya (KES) stores; dormant elsewhere */}
      {(selectedRestaurant?.currencySettings?.countryCode === 'KE' || selectedRestaurant?.currencySettings?.currencyCode === 'KES') && restaurantId && (
        <div style={{ marginBottom: '24px' }}>
          <EtimsSettings restaurantId={restaurantId} />
        </div>
      )}

      {/* Header */}
      <div style={{ marginBottom: '20px' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#1f2937', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FaPercentage size={18} />
          Tax & Business Identity
        </h2>
        <p style={{ color: '#6b7280', margin: 0, fontSize: '13px' }}>
          Configure tax rates, business registration, and legal identity for your restaurants
        </p>
      </div>

      {/* Loading skeleton while restaurants are being fetched */}
      {initialLoading && restaurants.length === 0 && <AdminTabSkeleton variant="two-panel" />}

      {/* Restaurant Selection */}
      {!(initialLoading && restaurants.length === 0) && (
        <>
          <div style={{ marginBottom: '20px' }}>
            <p style={{ fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '8px' }}>Select Restaurant</p>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {restaurants.map((restaurant) => (
                <button
                  key={restaurant.id}
                  onClick={() => setSelectedRestaurant(restaurant)}
                  style={{
                    backgroundColor: selectedRestaurant?.id === restaurant.id ? '#111827' : 'white',
                    color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                    padding: '6px 14px', borderRadius: '8px', fontWeight: 500, fontSize: '13px',
                    border: selectedRestaurant?.id === restaurant.id ? '1px solid #111827' : '1px solid #e5e7eb',
                    cursor: 'pointer', transition: 'all 0.2s', display: 'flex', alignItems: 'center', gap: '6px'
                  }}
                >
                  <FaStore size={12} />
                  {restaurant.name}
                </button>
              ))}
            </div>
          </div>

          {!selectedRestaurant && (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: '#6b7280' }}>
              <FaStore size={48} style={{ marginBottom: '16px', opacity: 0.5 }} />
              <p style={{ fontSize: '16px', margin: 0 }}>Please select a restaurant to manage settings</p>
            </div>
          )}
        </>
      )}

      {selectedRestaurant && (
        <div>
          {/* Tax Compliance Disclaimer */}
          <div style={{
            padding: '12px 16px', borderRadius: '10px', marginBottom: '20px',
            backgroundColor: taxSettings.taxComplianceAccepted === false ? '#fffbeb' : '#f0fdf4',
            border: `1px solid ${taxSettings.taxComplianceAccepted === false ? '#fde68a' : '#bbf7d0'}`,
            display: 'flex', alignItems: 'flex-start', gap: '10px',
          }}>
            <input
              type="checkbox"
              checked={taxSettings.taxComplianceAccepted !== false}
              onChange={(e) => setTaxSettings(prev => ({ ...prev, taxComplianceAccepted: e.target.checked }))}
              style={{ width: '16px', height: '16px', marginTop: '2px', flexShrink: 0, accentColor: '#059669', cursor: 'pointer' }}
            />
            <div style={{ fontSize: '12px', color: '#374151', lineHeight: '1.5' }}>
              <span style={{ fontWeight: 600 }}>Tax Compliance Notice:</span>{' '}
              Tax rates configured here must comply with your country&#39;s current GST/VAT/sales tax regulations. It is your responsibility to ensure accurate tax setup as per applicable laws. DineOpen is a restaurant management tool and does not provide tax, legal, or financial advice. We are not liable for any tax misconfiguration, notices, penalties, or compliance issues. Please consult your Chartered Accountant (CA) or tax advisor for guidance.
            </div>
          </div>

          {/* ===== SIDE-BY-SIDE LAYOUT: Tax Rates (left) | Business Identity (right) ===== */}
          {/* Stacks vertically on mobile via CSS media query class */}
          <style>{`
            @media (max-width: 900px) {
              .tax-identity-grid { flex-direction: column !important; }
              .tax-identity-grid > div { min-width: 0 !important; }
            }
          `}</style>
          <div className="tax-identity-grid" style={{ display: 'flex', gap: '24px', alignItems: 'flex-start' }}>

            {/* ===== LEFT: TAX RATES ===== */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ padding: '20px', backgroundColor: '#fff', borderRadius: '14px', border: '1px solid #e5e7eb' }}>
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#1f2937', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FaPercentage size={14} style={{ color: '#ef4444' }} />
                  Tax Rates
                </h3>
                <p style={{ color: '#9ca3af', fontSize: '12px', margin: '0 0 16px' }}>Configure tax rates for this restaurant</p>

                {/* Tax Enable/Disable */}
                <div style={{ marginBottom: '16px' }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
                    <input type="checkbox" checked={taxSettings.enabled} onChange={(e) => {
                      const enabling = e.target.checked;
                      setTaxSettings(prev => {
                        const updated = { ...prev, enabled: enabling };
                        // Auto-add default tax when enabling for the first time
                        if (enabling && (!prev.taxes || prev.taxes.length === 0)) {
                          const defaultRate = countryCode === 'IN' ? 5 : 0;
                          updated.taxes = [{ id: `tax_${Date.now()}`, name: taxLabel, rate: defaultRate, enabled: true, type: 'percentage' }];
                        }
                        return updated;
                      });
                    }} style={{ width: '16px', height: '16px' }} />
                    Enable Tax Calculation
                  </label>
                  <p style={{ color: '#6b7280', fontSize: '12px', margin: '4px 0 0 24px' }}>Automatically calculate and add taxes to orders</p>
                </div>

                {taxSettings.enabled && (
                  <div>
                    {/* Country suggestion — fills the form only on an explicit click */}
                    {(() => {
                      const regime = getTaxRegime(countryCode);
                      return (
                        <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#eff6ff', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', marginBottom: '4px' }}>
                            <span style={{ fontSize: '15px' }}>🌍</span>
                            <span style={{ fontSize: '13px', fontWeight: 700, color: '#1e40af' }}>Suggested for {regime.country}</span>
                          </div>
                          <p style={{ fontSize: '11.5px', color: '#3730a3', margin: '0 0 10px', lineHeight: 1.4 }}>{regime.hint}</p>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                            {(regime.taxes && regime.taxes.length > 0) ? (
                              <button type="button" onClick={() => applyTaxRegime(regime)}
                                style={{ padding: '7px 13px', background: '#2563eb', color: '#fff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer' }}>
                                Use {regime.taxes.map(t => `${t.name} ${t.rate}%`).join(' + ')}
                              </button>
                            ) : null}
                            <button type="button" onClick={() => applyTaxRegime(TAX_FREE_PRESET)}
                              style={{ padding: '7px 13px', background: '#fff', color: '#334155', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}>
                              Tax-Free
                            </button>
                            {(regime.slabs && regime.slabs.length > 0) && (
                              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginLeft: '2px' }}>
                                <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Quick add:</span>
                                {regime.slabs.filter(r => r > 0).map(r => (
                                  <button key={r} type="button" onClick={() => addTaxAtRate(r)}
                                    style={{ padding: '4px 9px', background: '#fff', color: '#1e40af', border: '1px solid #bfdbfe', borderRadius: '999px', fontSize: '11.5px', fontWeight: 700, cursor: 'pointer' }}>
                                    {r}%
                                  </button>
                                ))}
                              </span>
                            )}
                          </div>
                          <p style={{ fontSize: '10.5px', color: '#94a3b8', margin: '8px 0 0' }}>Suggestions only — confirm rates with your accountant. Nothing changes until you Save.</p>
                        </div>
                      );
                    })()}
                    {/* GST Inclusive Pricing */}
                    <div style={{ marginBottom: '16px', padding: '12px', backgroundColor: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
                        <input type="checkbox"
                          checked={taxSettings.taxInclusivePricing || false}
                          onChange={(e) => setTaxSettings(prev => ({ ...prev, taxInclusivePricing: e.target.checked }))}
                          style={{ width: '16px', height: '16px' }} />
                        Menu prices include {taxLabel} (Inclusive Pricing)
                      </label>
                      <p style={{ color: '#6b7280', fontSize: '11px', margin: '4px 0 0 24px' }}>
                        When enabled, all menu prices are treated as {taxLabel}-inclusive. Tax will be back-calculated from the price. Individual items can override this setting from the menu editor.
                      </p>
                      {taxSettings.taxInclusivePricing && (
                        <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, color: '#374151', cursor: 'pointer', marginTop: '8px', marginLeft: '24px' }}>
                          <input type="checkbox"
                            checked={taxSettings.showInclusiveTaxOnBill !== false}
                            onChange={(e) => setTaxSettings(prev => ({ ...prev, showInclusiveTaxOnBill: e.target.checked }))}
                            style={{ width: '14px', height: '14px' }} />
                          Show tax breakdown on bill receipt
                        </label>
                      )}
                    </div>

                    {/* Tax Inclusive Items Picker */}
                    {menuItems.length > 0 && (
                      <div style={{ marginBottom: '16px', padding: '12px', backgroundColor: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                        <p style={{ fontSize: '12px', fontWeight: 600, color: '#166534', margin: '0 0 4px 0' }}>Tax Inclusive Items</p>
                        <p style={{ fontSize: '11px', color: '#6b7280', margin: '0 0 8px 0' }}>
                          Mark specific items whose price already includes tax. Tax will be back-calculated from these items.
                        </p>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                          {menuItems.filter(item => item.taxInclusive === true).map(item => (
                            <span key={item.id} style={{
                              fontSize: '10px', color: '#166534', backgroundColor: '#dcfce7',
                              padding: '2px 6px', borderRadius: '8px', border: '1px solid #bbf7d0',
                              display: 'flex', alignItems: 'center', gap: '3px'
                            }}>
                              {item.name}
                              <button onClick={() => setItemTaxInclusive(item.id, null)}
                                style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: 0, fontSize: '12px', lineHeight: 1 }}>
                                x
                              </button>
                            </span>
                          ))}
                        </div>
                        {showTaxInclusiveItemPicker ? (
                          <div style={{ marginTop: '4px', display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                            <select defaultValue="" onChange={(e) => { if (e.target.value) { setItemTaxInclusive(e.target.value, true); setShowTaxInclusiveItemPicker(false); } }}
                              style={{ flex: 1, minWidth: '120px', padding: '3px 6px', fontSize: '11px', borderRadius: '6px', border: '1px solid #d1d5db', outline: 'none' }}>
                              <option value="">Select an item...</option>
                              {menuItems.filter(item => item.taxInclusive !== true).map(item => (
                                <option key={item.id} value={item.id}>{item.name} {item.category ? `(${item.category})` : ''}</option>
                              ))}
                            </select>
                            <button onClick={() => setShowTaxInclusiveItemPicker(false)}
                              style={{ background: 'none', border: '1px solid #d1d5db', color: '#6b7280', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', cursor: 'pointer' }}>Cancel</button>
                          </div>
                        ) : (
                          <button onClick={() => setShowTaxInclusiveItemPicker(true)}
                            style={{ marginTop: '3px', background: 'none', border: '1px dashed #86efac', color: '#166534', padding: '2px 8px', borderRadius: '6px', fontSize: '10px', cursor: 'pointer' }}>
                            + Add Item
                          </button>
                        )}
                      </div>
                    )}

                    {/* Taxes */}
                    <div style={{ marginBottom: '16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>Taxes</span>
                        <button onClick={addTax}
                          style={{ backgroundColor: '#10b981', color: 'white', padding: '6px 12px', borderRadius: '8px', fontWeight: '600', fontSize: '12px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <FaPlus size={10} /> Add Tax
                        </button>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {taxSettings.taxes.map((tax, index) => (
                          <div key={tax.id} style={{ backgroundColor: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <input type="checkbox" checked={tax.enabled} onChange={() => toggleTaxEnabled(index)} style={{ width: '16px', height: '16px', flexShrink: 0 }} />
                              <input type="text" value={tax.name} onChange={(e) => updateTax(index, 'name', e.target.value)}
                                style={{ flex: 1, minWidth: '80px', padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', outline: 'none' }}
                                placeholder="Tax Name" />
                              <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                                <input type="number" value={tax.rate} onChange={(e) => updateTax(index, 'rate', parseFloat(e.target.value) || 0)}
                                  min="0" max="100" step="0.1"
                                  style={{ width: '65px', padding: '7px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', textAlign: 'center', outline: 'none' }} />
                                <span style={{ fontSize: '13px', color: '#6b7280' }}>%</span>
                              </div>
                              <button onClick={() => removeTax(index)}
                                style={{ backgroundColor: '#ef4444', color: 'white', padding: '6px', borderRadius: '6px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <FaTrash size={10} />
                              </button>
                            </div>
                            <div style={{ marginTop: '8px', paddingLeft: '24px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '11px', color: '#10b981', fontWeight: 500 }}>All items ·</span>
                              <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 600 }}>Applies to:</span>
                              {ALL_ORDER_TYPES.map(ot => {
                                const on = !Array.isArray(tax.orderTypes) || tax.orderTypes.length === 0 || tax.orderTypes.includes(ot);
                                const label = otLabel(ot);
                                return (
                                  <button key={ot} type="button" onClick={() => toggleTaxOrderType(index, ot)}
                                    style={{ padding: '3px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
                                      border: on ? '1px solid #10b981' : '1px solid #d1d5db',
                                      background: on ? '#ecfdf5' : '#fff', color: on ? '#047857' : '#9ca3af', transition: 'all 0.15s' }}>
                                    {on ? '✓ ' : ''}{label}
                                  </button>
                                );
                              })}
                              {(!Array.isArray(tax.orderTypes) || tax.orderTypes.length === 0)
                                ? <span style={{ fontSize: '10px', color: '#9ca3af' }}>(all order types)</span>
                                : null}
                              {(selectedRestaurant?.currencySettings?.countryCode === 'KE' || selectedRestaurant?.currencySettings?.currencyCode === 'KES') && (
                                <label
                                  title="Send this tax to KRA / eTIMS. VAT: yes. Levies (e.g. Catering Levy) are collected & shown on the bill but are NOT part of the fiscal invoice — leave unchecked."
                                  style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11px', color: '#6b7280', fontWeight: 600, cursor: 'pointer', marginLeft: 'auto' }}>
                                  <input type="checkbox"
                                    checked={tax.reportToEtims != null ? !!tax.reportToEtims : /vat|gst|sales\s*tax/i.test(tax.name || '')}
                                    onChange={(e) => updateTax(index, 'reportToEtims', e.target.checked)}
                                    style={{ width: '13px', height: '13px' }} />
                                  → KRA/eTIMS
                                </label>
                              )}
                            </div>
                          </div>
                        ))}

                        {/* Category/Item-specific taxes (from taxGroups) */}
                        {(taxSettings.taxGroups || []).map((group) => (
                          <div key={group.id} style={{
                            backgroundColor: group.id === 'tax-exempt' ? '#fef2f2' : '#f8fafc',
                            border: `1px solid ${group.id === 'tax-exempt' ? '#fecaca' : '#e2e8f0'}`,
                            borderRadius: '10px', padding: '12px'
                          }}>
                            {editingGroup?.id === group.id ? (
                              <div>
                                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap' }}>
                                  <input type="text" value={editingGroup.name}
                                    onChange={(e) => setEditingGroup(prev => ({ ...prev, name: e.target.value }))}
                                    placeholder="Tax name" style={{ flex: 1, minWidth: '80px', padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', outline: 'none' }} />
                                  {editingGroup.taxes.length > 0 && (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                                      <input type="number" value={editingGroup.taxes[0]?.rate || 0} min="0" max="100" step="0.1"
                                        onChange={(e) => setEditingGroup(prev => ({ ...prev, taxes: prev.taxes.map((t, i) => i === 0 ? { ...t, rate: parseFloat(e.target.value) || 0 } : t) }))}
                                        style={{ width: '65px', padding: '7px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', textAlign: 'center', outline: 'none' }} />
                                      <span style={{ fontSize: '13px', color: '#6b7280' }}>%</span>
                                    </div>
                                  )}
                                </div>
                                <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                                  <button onClick={() => setEditingGroup(null)}
                                    style={{ background: 'none', border: '1px solid #d1d5db', color: '#6b7280', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', cursor: 'pointer' }}>Cancel</button>
                                  <button onClick={() => updateTaxGroup(group.id, { name: editingGroup.name, taxes: editingGroup.taxes })}
                                    style={{ backgroundColor: '#7c3aed', color: 'white', padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: '600', border: 'none', cursor: 'pointer' }}>Save</button>
                                </div>
                              </div>
                            ) : (
                              <div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <div style={{ flex: 1 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                      <span style={{ fontWeight: 600, fontSize: '13px', color: '#1f2937' }}>{group.name}</span>
                                      {group.taxes.length === 0 ? (
                                        <span style={{ fontSize: '11px', color: '#ef4444', backgroundColor: '#fef2f2', padding: '1px 6px', borderRadius: '4px' }}>Tax Exempt</span>
                                      ) : (
                                        <span style={{ fontSize: '12px', color: '#6b7280' }}>
                                          {group.taxes.map(gt => `${gt.rate}%`).join(' + ')}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  {group.id !== 'tax-exempt' && (
                                    <button onClick={() => setEditingGroup({ ...group, taxes: [...group.taxes] })}
                                      style={{ background: 'none', border: 'none', color: '#7c3aed', cursor: 'pointer', padding: '4px' }}>
                                      <FaEdit size={12} />
                                    </button>
                                  )}
                                  <button onClick={() => removeTaxGroup(group.id)}
                                    style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '4px' }}>
                                    <FaTrash size={11} />
                                  </button>
                                </div>

                                {group.id !== 'tax-exempt' && (group.taxes || []).length > 0 && (taxSettings.taxes || []).some(t => t.enabled) && (
                                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '11px', color: '#6b7280', cursor: 'pointer' }}>
                                    <input type="checkbox" checked={group.alsoApplyGlobalTax || false}
                                      onChange={(e) => updateTaxGroup(group.id, { alsoApplyGlobalTax: e.target.checked })}
                                      style={{ accentColor: '#7c3aed' }} />
                                    Also apply global taxes ({(taxSettings.taxes || []).filter(t => t.enabled).map(t => `${t.name} ${t.rate}%`).join(', ')})
                                  </label>
                                )}

                                {categories.length > 0 && (
                                  <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed #e5e7eb' }}>
                                    <p style={{ fontSize: '10px', fontWeight: 600, color: '#6b7280', margin: '0 0 5px 0' }}>Apply to categories:</p>
                                    <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                      {categories.map(cat => {
                                        const isAssigned = cat.taxGroupId === group.id;
                                        const assignedElsewhere = cat.taxGroupId && cat.taxGroupId !== group.id;
                                        const otherGroup = assignedElsewhere ? (taxSettings.taxGroups || []).find(g => g.id === cat.taxGroupId) : null;
                                        return (
                                          <button key={cat.id} onClick={() => toggleCategoryTaxGroup(cat.id, group.id)}
                                            title={assignedElsewhere ? `Currently: ${otherGroup?.name || '?'}` : ''}
                                            style={{
                                              padding: '2px 8px', borderRadius: '12px', fontSize: '11px',
                                              fontWeight: isAssigned ? 600 : 400,
                                              backgroundColor: isAssigned ? '#7c3aed' : assignedElsewhere ? '#fef3c7' : '#f3f4f6',
                                              color: isAssigned ? 'white' : assignedElsewhere ? '#92400e' : '#374151',
                                              border: `1px solid ${isAssigned ? '#7c3aed' : assignedElsewhere ? '#fcd34d' : '#d1d5db'}`,
                                              cursor: 'pointer', transition: 'all 0.15s'
                                            }}>
                                            {cat.emoji || ''} {cat.name}
                                            {assignedElsewhere && ` (${otherGroup?.name || '?'})`}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {menuItems.length > 0 && (
                                  <div style={{ marginTop: '4px' }}>
                                    {(() => {
                                      const assignedItems = menuItems.filter(item => item.taxGroupId === group.id);
                                      return (
                                        <>
                                          {assignedItems.length > 0 && (
                                            <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '4px' }}>
                                              <span style={{ fontSize: '10px', color: '#6b7280', alignSelf: 'center' }}>Items:</span>
                                              {assignedItems.map(item => (
                                                <span key={item.id} style={{ fontSize: '10px', color: '#7c3aed', backgroundColor: '#f5f3ff', padding: '2px 6px', borderRadius: '8px', border: '1px solid #ddd6fe', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                  {item.name}
                                                  <button onClick={() => setItemTaxGroup(item.id, null)}
                                                    style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: 0, fontSize: '12px', lineHeight: 1 }}>x</button>
                                                </span>
                                              ))}
                                            </div>
                                          )}
                                          {showItemPicker === group.id ? (
                                            <div style={{ marginTop: '4px', display: 'flex', gap: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                                              <select defaultValue="" onChange={(e) => { if (e.target.value) { setItemTaxGroup(e.target.value, group.id); setShowItemPicker(null); } }}
                                                style={{ flex: 1, minWidth: '120px', padding: '3px 6px', fontSize: '11px', borderRadius: '6px', border: '1px solid #d1d5db', outline: 'none' }}>
                                                <option value="">Select an item...</option>
                                                {menuItems.filter(item => item.taxGroupId !== group.id).map(item => (
                                                  <option key={item.id} value={item.id}>{item.name} {item.category ? `(${item.category})` : ''}</option>
                                                ))}
                                              </select>
                                              <button onClick={() => setShowItemPicker(null)}
                                                style={{ background: 'none', border: '1px solid #d1d5db', color: '#6b7280', padding: '2px 6px', borderRadius: '4px', fontSize: '10px', cursor: 'pointer' }}>Cancel</button>
                                            </div>
                                          ) : (
                                            <button onClick={() => setShowItemPicker(group.id)}
                                              style={{ marginTop: '3px', background: 'none', border: '1px dashed #c4b5fd', color: '#7c3aed', padding: '2px 8px', borderRadius: '6px', fontSize: '10px', cursor: 'pointer' }}>
                                              + Add item
                                            </button>
                                          )}
                                        </>
                                      );
                                    })()}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ))}

                        {taxSettings.taxes.length === 0 && (taxSettings.taxGroups || []).length === 0 && (
                          <p style={{ color: '#9ca3af', fontSize: '12px', textAlign: 'center', padding: '12px 0' }}>
                            No taxes configured. Click &ldquo;Add Tax&rdquo; to create one.
                          </p>
                        )}
                      </div>

                      {/* Add specific tax */}
                      {showAddGroup ? (
                        <div style={{ backgroundColor: '#f5f3ff', border: '1px solid #c4b5fd', borderRadius: '10px', padding: '12px', marginTop: '10px' }}>
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '6px', flexWrap: 'wrap' }}>
                            <input type="text" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)}
                              placeholder="Tax name (e.g., State VAT)"
                              style={{ flex: 1, minWidth: '120px', padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', outline: 'none', boxSizing: 'border-box' }} />
                            {newGroupTaxes.length > 0 && (
                              <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                                <input type="number" value={newGroupTaxes[0]?.rate || 0} min="0" max="100" step="0.1"
                                  onChange={(e) => setNewGroupTaxes(prev => prev.map((t, i) => i === 0 ? { ...t, rate: parseFloat(e.target.value) || 0, name: newGroupName || t.name } : t))}
                                  style={{ width: '65px', padding: '7px 8px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '13px', textAlign: 'center', outline: 'none' }} />
                                <span style={{ fontSize: '13px', color: '#6b7280' }}>%</span>
                              </div>
                            )}
                          </div>
                          <p style={{ fontSize: '10px', color: '#7c3aed', margin: '0 0 6px 0' }}>Only applies to categories/items you select</p>
                          <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                            <button onClick={() => setShowAddGroup(false)}
                              style={{ background: 'none', border: '1px solid #d1d5db', color: '#6b7280', padding: '5px 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer' }}>Cancel</button>
                            <button onClick={() => {
                              if (!newGroupName.trim()) return;
                              const rate = newGroupTaxes[0]?.rate || 0;
                              const newGroup = { id: `tg_${Date.now()}`, name: newGroupName.trim(), taxes: [{ id: `gt_${Date.now()}`, name: newGroupName.trim(), rate, type: 'percentage' }] };
                              setTaxSettings(prev => ({ ...prev, taxGroups: [...(prev.taxGroups || []), newGroup] }));
                              setNewGroupName(''); setNewGroupTaxes([]); setShowAddGroup(false);
                            }} disabled={!newGroupName.trim()}
                              style={{ backgroundColor: newGroupName.trim() ? '#7c3aed' : '#d1d5db', color: 'white', padding: '5px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: '600', border: 'none', cursor: newGroupName.trim() ? 'pointer' : 'not-allowed' }}>
                              Add Tax
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' }}>
                          <button onClick={() => { setShowAddGroup(true); setNewGroupName(''); setNewGroupTaxes([{ id: `gt_${Date.now()}`, name: '', rate: 0, type: 'percentage' }]); }}
                            style={{ backgroundColor: '#7c3aed', color: 'white', padding: '6px 12px', borderRadius: '8px', fontWeight: '600', fontSize: '12px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <FaPlus size={10} /> Category/Item Tax
                          </button>
                          {!(taxSettings.taxGroups || []).some(g => g.id === 'tax-exempt') && (
                            <button onClick={addTaxExemptGroup}
                              style={{ backgroundColor: 'white', color: '#6b7280', padding: '6px 12px', borderRadius: '8px', fontWeight: '600', fontSize: '12px', border: '1px solid #d1d5db', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}>
                              <FaPlus size={9} /> Tax Exempt
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                  </div>
                )}

                {/* Additional Charges (packaging, service, etc.) — generic %/fixed, per order type */}
                <AdditionalChargesSettings
                  charges={taxSettings.additionalCharges}
                  onChange={(next) => setTaxSettings((prev) => ({ ...prev, additionalCharges: next }))}
                  currencySymbol={selectedRestaurant?.currencySettings?.currencySymbol || '₹'}
                />

                {/* Save Tax Button — always visible so user can save disabled state */}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '16px' }}>
                  <button onClick={() => saveTaxSettings()} disabled={saving}
                    style={{
                      backgroundColor: saving ? '#9ca3af' : '#ef4444', color: 'white', padding: '10px 20px', borderRadius: '8px',
                      fontWeight: '600', fontSize: '13px', border: 'none', cursor: saving ? 'not-allowed' : 'pointer',
                      display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                    }}>
                    {saving ? <><FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} /> Saving...</> : <><FaSave size={12} /> Save Tax Settings</>}
                  </button>
                </div>

                {/* Discount Settings */}
                <div style={{ marginTop: '24px', borderTop: '1px solid #e5e7eb', paddingTop: '16px' }}>
                  <h4 style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: '0 0 4px 0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaPercentage size={12} />
                    Discount Settings
                  </h4>
                  <p style={{ color: '#6b7280', fontSize: '12px', margin: '0 0 12px 0' }}>Control how discounts work on billing</p>

                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '12px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={taxSettings.discountSettings?.enabled || false}
                      onChange={(e) => setTaxSettings(prev => ({ ...prev, discountSettings: { ...prev.discountSettings, enabled: e.target.checked } }))}
                      style={{ width: '16px', height: '16px' }} />
                    Enable Discounts on Dashboard
                  </label>

                  {taxSettings.discountSettings?.enabled && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', padding: '12px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
                        <input type="checkbox" checked={taxSettings.discountSettings?.allowManualDiscount !== false}
                          onChange={(e) => setTaxSettings(prev => ({ ...prev, discountSettings: { ...prev.discountSettings, allowManualDiscount: e.target.checked } }))}
                          style={{ width: '15px', height: '15px' }} />
                        Allow Manual Discount Input
                      </label>

                      {taxSettings.discountSettings?.allowManualDiscount !== false && (
                        <div>
                          <p style={{ fontSize: '12px', fontWeight: 600, color: '#374151', margin: '0 0 6px 0' }}>Who can apply manual discounts?</p>
                          <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                            {allRoles.map(role => {
                              const roles = taxSettings.discountSettings?.manualDiscountRoles || ['owner'];
                              const isSelected = roles.includes(role);
                              return (
                                <button key={role} onClick={() => {
                                  setTaxSettings(prev => {
                                    const current = prev.discountSettings?.manualDiscountRoles || ['owner'];
                                    const updated = isSelected ? current.filter(r => r !== role) : [...current, role];
                                    return { ...prev, discountSettings: { ...prev.discountSettings, manualDiscountRoles: updated.length > 0 ? updated : ['owner'] } };
                                  });
                                }} style={{
                                  padding: '4px 10px', borderRadius: '14px', fontSize: '11px', fontWeight: 600,
                                  border: isSelected ? '1px solid #111827' : '1px solid #d1d5db',
                                  backgroundColor: isSelected ? '#111827' : 'white',
                                  color: isSelected ? 'white' : '#6b7280',
                                  cursor: 'pointer', textTransform: 'capitalize', transition: 'all 0.15s'
                                }}>{role}</button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                        <div>
                          <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 4px 0' }}>Max % Discount</p>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                            <input type="number" min="1" max="100" step="1"
                              value={taxSettings.discountSettings?.maxDiscountPercent || 100}
                              onChange={(e) => setTaxSettings(prev => ({ ...prev, discountSettings: { ...prev.discountSettings, maxDiscountPercent: parseInt(e.target.value) || 100 } }))}
                              style={{ width: '60px', padding: '5px 6px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px', textAlign: 'center' }} />
                            <span style={{ fontSize: '12px', color: '#6b7280' }}>%</span>
                          </div>
                        </div>
                        <div>
                          <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 4px 0' }}>Max Flat Discount</p>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '3px' }}>
                            {currencySymbol && <span style={{ fontSize: '12px', color: '#6b7280' }}>{currencySymbol}</span>}
                            <input type="number" min="0" step="1" placeholder="No limit"
                              value={taxSettings.discountSettings?.maxDiscountAmount || ''}
                              onChange={(e) => setTaxSettings(prev => ({ ...prev, discountSettings: { ...prev.discountSettings, maxDiscountAmount: e.target.value ? parseInt(e.target.value) : null } }))}
                              style={{ width: '90px', padding: '5px 6px', border: '1px solid #d1d5db', borderRadius: '6px', fontSize: '12px', textAlign: 'center' }} />
                          </div>
                        </div>
                      </div>

                      {/* WhatsApp OTP approval for manual discounts (owner/admin only) */}
                      {taxSettings.discountSettings?.allowManualDiscount !== false && (() => {
                        const ds = taxSettings.discountSettings || {};
                        const on = ds.requireOtpApproval === true;
                        const setDs = (patch) => setTaxSettings(prev => ({ ...prev, discountSettings: { ...prev.discountSettings, ...patch } }));
                        const inputStyle = { width: '100%', maxWidth: '320px', padding: '7px 10px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '12px', outline: 'none', backgroundColor: canManageDiscountOtp ? '#fff' : '#f3f4f6' };
                        return (
                          <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: '12px' }}>
                            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', fontWeight: 600, color: '#374151', cursor: canManageDiscountOtp ? 'pointer' : 'not-allowed' }}>
                              <input type="checkbox" checked={on} disabled={!canManageDiscountOtp}
                                onChange={(e) => setDs({ requireOtpApproval: e.target.checked })}
                                style={{ width: '15px', height: '15px', marginTop: '1px' }} />
                              <span>
                                Require WhatsApp OTP approval for manual discounts
                                <span style={{ display: 'block', fontSize: '11px', fontWeight: 500, color: '#6b7280', marginTop: '2px' }}>
                                  When staff enter a manual discount, a one-time code is sent to the number below. The discount is applied to the bill only after the code is entered. Owner &amp; Admin don&apos;t need a code.
                                </span>
                              </span>
                            </label>
                            {on && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '10px', paddingLeft: '23px' }}>
                                <div>
                                  <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 4px 0' }}>Approval WhatsApp number</p>
                                  <input type="tel" placeholder="e.g. +919876543210 (with country code)" disabled={!canManageDiscountOtp}
                                    value={ds.otpApprovalWhatsapp || ''}
                                    onChange={(e) => setDs({ otpApprovalWhatsapp: e.target.value.replace(/[^\d+]/g, '') })}
                                    style={inputStyle} />
                                </div>
                                <div>
                                  <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 4px 0' }}>Approval email (fallback, optional)</p>
                                  <input type="email" placeholder="manager@example.com" disabled={!canManageDiscountOtp}
                                    value={ds.otpApprovalEmail || ''}
                                    onChange={(e) => setDs({ otpApprovalEmail: e.target.value.trim() })}
                                    style={inputStyle} />
                                </div>
                                {!ds.otpApprovalWhatsapp && !ds.otpApprovalEmail && (
                                  <p style={{ fontSize: '11px', fontWeight: 600, color: '#dc2626', margin: 0 }}>
                                    ⚠ Add a WhatsApp number (or email) — otherwise no approval code can be sent and staff can&apos;t apply manual discounts.
                                  </p>
                                )}
                                {ds.otpApprovalWhatsapp && !/^\+\d{8,15}$/.test(ds.otpApprovalWhatsapp) && (
                                  <p style={{ fontSize: '11px', fontWeight: 600, color: '#d97706', margin: 0 }}>
                                    Include the country code, e.g. +91… or +974…
                                  </p>
                                )}
                              </div>
                            )}
                            {!canManageDiscountOtp && (
                              <p style={{ fontSize: '11px', color: '#9ca3af', margin: '8px 0 0 23px' }}>Only the Owner or Admin can change discount approval settings.</p>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  )}

                  {/* Save Discount Settings */}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '12px' }}>
                    <button onClick={() => saveTaxSettings()} disabled={saving}
                      style={{
                        backgroundColor: saving ? '#9ca3af' : '#ef4444', color: 'white', padding: '8px 16px', borderRadius: '8px',
                        border: 'none', fontSize: '12px', fontWeight: '600', cursor: saving ? 'not-allowed' : 'pointer',
                        display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                      }}>
                      {saving ? <><FaSpinner size={11} style={{ animation: 'spin 1s linear infinite' }} /> Saving...</> : <><FaSave size={11} /> Save Discount Settings</>}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* ===== RIGHT: BUSINESS IDENTITY ===== */}
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ padding: '20px', backgroundColor: '#fff', borderRadius: '14px', border: '1px solid #e5e7eb' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                  <div>
                    <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#1f2937', margin: '0 0 4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <FaIdBadge size={14} style={{ color: '#ef4444' }} />
                      Business Identity
                    </h3>
                    <p style={{ color: '#9ca3af', fontSize: '12px', margin: 0 }}>Legal identity shown on invoices</p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaGlobe size={12} style={{ color: '#6b7280' }} />
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      style={{ padding: '5px 8px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '12px', color: '#374151', backgroundColor: '#f8fafc', outline: 'none', cursor: 'pointer' }}
                    >
                      {Object.entries(COUNTRY_IDENTITY_FIELDS).map(([code, config]) => (
                        <option key={code} value={code}>{config.label} ({code})</option>
                      ))}
                      <option value="OTHER">Other</option>
                    </select>
                  </div>
                </div>

                {biLoading ? (
                  <div style={{ textAlign: 'center', padding: '40px', color: '#6b7280' }}><FaSpinner className="animate-spin" style={{ marginRight: '8px' }} />Loading...</div>
                ) : (
                  <>
                    {biMessage && (
                      <div style={{ padding: '8px 12px', borderRadius: '8px', marginBottom: '12px', fontSize: '12px', fontWeight: '600',
                        backgroundColor: biMessage.type === 'success' ? '#ecfdf5' : '#fef2f2',
                        color: biMessage.type === 'success' ? '#059669' : '#dc2626',
                        border: `1px solid ${biMessage.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
                      }}>{biMessage.text}</div>
                    )}

                    {/* Legal Business Name */}
                    <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '5px' }}>Legal Business Name</label>
                      <input value={biSettings.legalBusinessName} onChange={e => setBiSettings(s => ({ ...s, legalBusinessName: e.target.value }))} placeholder="Registered company/firm name" style={inputStyle} />
                      <p style={{ fontSize: '10px', color: '#9ca3af', marginTop: '3px' }}>The official registered name of your business entity</p>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
                        <button
                          onClick={() => setBiSettings(s => ({ ...s, showLegalNameOnInvoice: !s.showLegalNameOnInvoice }))}
                          style={{
                            width: '36px', height: '20px', borderRadius: '10px', border: 'none', cursor: 'pointer', position: 'relative', transition: 'background 0.2s',
                            backgroundColor: biSettings.showLegalNameOnInvoice ? '#059669' : '#d1d5db',
                          }}
                        >
                          <div style={{
                            width: '16px', height: '16px', borderRadius: '50%', backgroundColor: 'white', position: 'absolute', top: '2px', transition: 'left 0.2s',
                            left: biSettings.showLegalNameOnInvoice ? '18px' : '2px', boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                          }} />
                        </button>
                        <span style={{ fontSize: '12px', color: '#374151', fontWeight: '500' }}>Show on Invoice</span>
                      </div>
                    </div>

                    {/* Country-specific fields */}
                    {identityConfig.fields.map(field => (
                      <div key={field.key} style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#374151', marginBottom: '5px' }}>{field.label}</label>
                        <input
                          value={biSettings[field.key] || ''}
                          onChange={e => {
                            const val = field.transform ? field.transform(e.target.value) : e.target.value;
                            setBiSettings(s => ({ ...s, [field.key]: val }));
                          }}
                          placeholder={field.placeholder}
                          style={inputStyle}
                        />
                        {field.hint && <p style={{ fontSize: '10px', color: '#9ca3af', marginTop: '3px' }}>{field.hint}</p>}

                        {field.showKey && field.showLabel && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' }}>
                            <button
                              onClick={() => setBiSettings(s => ({ ...s, [field.showKey]: !s[field.showKey] }))}
                              style={{
                                width: '36px', height: '20px', borderRadius: '10px', border: 'none', cursor: 'pointer', position: 'relative', transition: 'background 0.2s',
                                backgroundColor: biSettings[field.showKey] ? '#059669' : '#d1d5db',
                              }}
                            >
                              <div style={{
                                width: '16px', height: '16px', borderRadius: '50%', backgroundColor: 'white', position: 'absolute', top: '2px', transition: 'left 0.2s',
                                left: biSettings[field.showKey] ? '18px' : '2px', boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                              }} />
                            </button>
                            <span style={{ fontSize: '12px', color: '#374151', fontWeight: '500' }}>{field.showLabel}</span>
                          </div>
                        )}
                      </div>
                    ))}

                    <button onClick={handleBiSave} disabled={biSaving} style={{
                      width: '100%', padding: '12px', borderRadius: '10px', border: 'none', fontWeight: '600', fontSize: '14px', cursor: 'pointer', marginTop: '4px',
                      background: !biSaving ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#e2e8f0',
                      color: !biSaving ? 'white' : '#9ca3af',
                      opacity: biSaving ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                    }}>{biSaving ? <><FaSpinner className="animate-spin" size={13} /> Saving...</> : 'Save Business Identity'}</button>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// Payment Settings Component (UPI)
const PaymentSettings = ({ restaurants, selectedRestaurant, setSelectedRestaurant }) => {
  const { showSuccess, showError, showWarning, NotificationContainer: PaymentNotifications } = useNotification();
  const [settings, setSettings] = useState({
    upiEnabled: false,
    upiId: '',
    upiQrCodeUrl: '',
    upiDisplayName: '',
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  // Toast state removed — using useNotification instead

  const loadSettings = async (restaurantId) => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const response = await apiClient.get(`/api/restaurants/${restaurantId}/customer-app-settings`);
      const ps = response?.settings?.paymentSettings || {};
      setSettings({
        upiEnabled: !!ps.upiEnabled,
        upiId: ps.upiId || '',
        upiQrCodeUrl: ps.upiQrCodeUrl || '',
        upiDisplayName: ps.upiDisplayName || '',
      });
    } catch (e) {
      console.error('Error loading payment settings:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedRestaurant?.id) loadSettings(selectedRestaurant.id);
  }, [selectedRestaurant?.id]);

  const handleSave = async () => {
    if (!selectedRestaurant?.id) return;
    setSaving(true);
    try {
      // Merge with existing customer-app-settings to avoid wiping other fields
      const existing = await apiClient.get(`/api/restaurants/${selectedRestaurant.id}/customer-app-settings`);
      const merged = {
        ...(existing?.settings || {}),
        paymentSettings: {
          ...(existing?.settings?.paymentSettings || {}),
          ...settings,
        },
      };
      await apiClient.put(`/api/restaurants/${selectedRestaurant.id}/customer-app-settings`, merged);
      showSuccess('Payment settings saved');
    } catch (e) {
      console.error('Error saving payment settings:', e);
      showError('Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleUpload = async (file) => {
    if (!file) return;
    const allowed = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
    if (!allowed.includes(file.type)) { showWarning('Only JPEG/PNG/WebP images allowed'); return; }
    if (file.size > 5 * 1024 * 1024) { showWarning('Max 5MB'); return; }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('image', file);
      const res = await apiClient.uploadImage(formData);
      if (res.imageUrl) {
        setSettings(prev => ({ ...prev, upiQrCodeUrl: res.imageUrl }));
        showSuccess('QR uploaded');
      }
    } catch (e) {
      showError('Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div>
      <PaymentNotifications />
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#111827', margin: 0, display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FaCreditCard color="#6366f1" /> Payment Settings
          </h2>
          <p style={{ fontSize: '13px', color: '#6b7280', margin: '4px 0 0' }}>
            Enable UPI payment option for customers ordering online. Customers will see your QR + UPI ID after placing an order.
          </p>
        </div>
        <select
          value={selectedRestaurant?.id || ''}
          onChange={(e) => {
            const r = restaurants.find(x => x.id === e.target.value);
            if (r) setSelectedRestaurant(r);
          }}
          style={{ padding: '10px 14px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '14px', minWidth: '220px' }}
        >
          <option value="">Select restaurant…</option>
          {restaurants.map(r => (<option key={r.id} value={r.id}>{r.name}</option>))}
        </select>
      </div>

      {/* Razorpay / Paytm (and future gateways) — connect in one place, above the UPI section */}
      <PaymentGatewaysPanel restaurantId={selectedRestaurant?.id} notify={(m) => showSuccess(m)} />

      {!selectedRestaurant ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: '#6b7280' }}>
          Please select a restaurant to manage payment settings
        </div>
      ) : loading ? (
        <div style={{ textAlign: 'center', padding: '60px' }}>
          <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={28} color="#6366f1" />
        </div>
      ) : (
        <div style={{ maxWidth: '640px' }}>
          {/* Toggle */}
          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            padding: '16px 20px', backgroundColor: '#f9fafb', borderRadius: '12px',
            border: '1px solid #e5e7eb', marginBottom: '20px',
          }}>
            <div>
              <div style={{ fontSize: '15px', fontWeight: 600, color: '#111827' }}>Enable UPI Payment</div>
              <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
                Customers will see UPI QR after placing order
              </div>
            </div>
            <button
              onClick={() => setSettings(prev => ({ ...prev, upiEnabled: !prev.upiEnabled }))}
              style={{
                background: 'none', border: 'none', cursor: 'pointer',
                color: settings.upiEnabled ? '#16a34a' : '#9ca3af',
              }}
            >
              {settings.upiEnabled ? <FaToggleOn size={36} /> : <FaToggleOff size={36} />}
            </button>
          </div>

          {settings.upiEnabled && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
              {/* UPI ID */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>
                  UPI ID *
                </label>
                <input
                  type="text"
                  value={settings.upiId}
                  onChange={(e) => setSettings(prev => ({ ...prev, upiId: e.target.value }))}
                  placeholder="yourrestaurant@paytm"
                  style={{
                    width: '100%', padding: '12px', border: '2px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px', boxSizing: 'border-box', fontFamily: 'monospace',
                  }}
                />
                <p style={{ margin: '6px 0 0', fontSize: '12px', color: '#6b7280' }}>
                  e.g. name@paytm, name@upi, 9876543210@ybl
                </p>
              </div>

              {/* Display Name */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>
                  Display Name (shown to customers)
                </label>
                <input
                  type="text"
                  value={settings.upiDisplayName}
                  onChange={(e) => setSettings(prev => ({ ...prev, upiDisplayName: e.target.value }))}
                  placeholder={selectedRestaurant?.name || 'Your Restaurant Name'}
                  style={{
                    width: '100%', padding: '12px', border: '2px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '14px', boxSizing: 'border-box',
                  }}
                />
              </div>

              {/* QR Upload */}
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>
                  UPI QR Code Image
                </label>
                {settings.upiQrCodeUrl ? (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px', border: '1px solid #e5e7eb' }}>
                    <div style={{ padding: '12px', backgroundColor: '#fff', borderRadius: '12px', border: '2px solid #e5e7eb', boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                      <img src={settings.upiQrCodeUrl} alt="UPI QR" style={{ width: '200px', height: '200px', objectFit: 'contain', display: 'block' }} />
                    </div>
                    <div style={{ fontSize: '12px', color: '#16a34a', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <FaCheckCircle size={12} /> QR Code uploaded
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <label style={{
                        padding: '8px 16px', backgroundColor: '#eef2ff', color: '#6366f1',
                        border: '1px solid #c7d2fe', borderRadius: '8px', fontSize: '13px', fontWeight: 600,
                        cursor: uploading ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                        opacity: uploading ? 0.6 : 1,
                      }}>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/jpg,image/webp"
                          onChange={(e) => handleUpload(e.target.files?.[0])}
                          style={{ display: 'none' }}
                          disabled={uploading}
                        />
                        {uploading ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={12} /> : <FaDownload size={12} />}
                        {uploading ? 'Uploading…' : 'Change QR'}
                      </label>
                      <button
                        onClick={() => setSettings(prev => ({ ...prev, upiQrCodeUrl: '' }))}
                        disabled={uploading}
                        style={{
                          padding: '8px 16px', backgroundColor: '#fee2e2', color: '#dc2626',
                          border: '1px solid #fecaca', borderRadius: '8px', fontSize: '13px', fontWeight: 600,
                          cursor: uploading ? 'not-allowed' : 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                          opacity: uploading ? 0.6 : 1,
                        }}
                      >
                        <FaTimes size={12} /> Remove
                      </button>
                    </div>
                  </div>
                ) : (
                  <label style={{
                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                    padding: '32px', border: '2px dashed #cbd5e1', borderRadius: '12px',
                    backgroundColor: '#f8fafc', cursor: uploading ? 'not-allowed' : 'pointer', gap: '8px',
                    opacity: uploading ? 0.6 : 1,
                  }}>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/jpg,image/webp"
                      onChange={(e) => handleUpload(e.target.files?.[0])}
                      style={{ display: 'none' }}
                      disabled={uploading}
                    />
                    {uploading ? (
                      <>
                        <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={24} color="#6366f1" />
                        <span style={{ fontSize: '13px', color: '#6366f1', fontWeight: 600 }}>Uploading…</span>
                      </>
                    ) : (
                      <>
                        <FaDownload size={24} color="#6366f1" />
                        <span style={{ fontSize: '13px', color: '#374151', fontWeight: 600 }}>Click to upload QR image</span>
                        <span style={{ fontSize: '11px', color: '#9ca3af' }}>JPEG/PNG/WebP, max 5MB</span>
                      </>
                    )}
                  </label>
                )}
              </div>
            </div>
          )}

          {/* Save */}
          <div style={{ marginTop: '24px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            <button
              onClick={handleSave}
              disabled={saving || (settings.upiEnabled && !settings.upiId.trim())}
              style={{
                padding: '12px 24px', backgroundColor: saving ? '#9ca3af' : '#6366f1',
                color: '#fff', border: 'none', borderRadius: '10px', fontSize: '14px',
                fontWeight: 700, cursor: saving ? 'not-allowed' : 'pointer',
                display: 'flex', alignItems: 'center', gap: '8px',
              }}
            >
              {saving ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} /> : <FaSave />}
              {saving ? 'Saving…' : 'Save Payment Settings'}
            </button>
          </div>

          {/* Toast replaced with useNotification */}
        </div>
      )}
    </div>
  );
};

// Pricing Management Component (Multi-Tier + Legacy Zone Pricing)
const ZonePricingManagement = ({ restaurants, selectedRestaurant, setSelectedRestaurant, initialLoading }) => {
  const [pricingSettings, setPricingSettings] = useState({
    zonePricing: { enabled: false, zones: [] },
    multiPricing: { enabled: false, rules: [] }
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showZonePricing, setShowZonePricing] = useState(false);
  const [floors, setFloors] = useState([]);
  const [tables, setTables] = useState([]);
  const [showFloorManager, setShowFloorManager] = useState(false);
  const [newFloorName, setNewFloorName] = useState('');
  const [addingFloor, setAddingFloor] = useState(false);
  const [addingTableForFloor, setAddingTableForFloor] = useState(null);
  const [newTableData, setNewTableData] = useState({ name: '', capacity: 4 });
  const [addingTable, setAddingTable] = useState(false);
  const [deletingTableId, setDeletingTableId] = useState(null);
  const [deletingTableName, setDeletingTableName] = useState('');
  const [deleteTableReason, setDeleteTableReason] = useState('');
  const { formatCurrency } = useCurrency();
  const { showSuccess, showError, NotificationContainer: PricingNotifications } = useNotification();
  const [confirmModal, setConfirmModal] = useState({ open: false, title: '', message: '', onConfirm: null });

  const TAKEAWAY_NAMES = ['takeaway', 'take away', 'take-away'];
  const DELIVERY_NAMES = ['delivery'];

  const DEFAULT_RULES = [
    { id: 'rule_ac_dining', name: 'AC Dining', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: true, order: 0 },
    { id: 'rule_non_ac', name: 'Non-AC Dining', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: true, order: 1 },
    { id: 'rule_takeaway', name: 'Takeaway', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: false, order: 2 },
    { id: 'rule_delivery', name: 'Delivery', type: 'fixed', defaultMarkupType: 'none', defaultMarkupValue: 0, tableMappings: [], isActive: false, order: 3 },
  ];

  const loadPricingSettings = async (restaurantId) => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const response = await apiClient.getPricingSettings(restaurantId);
      if (response.settings) {
        setPricingSettings({
          zonePricing: response.settings.zonePricing || { enabled: false, zones: [] },
          multiPricing: response.settings.multiPricing || { enabled: false, rules: [] }
        });
      }
      // Load floors for table mapping dropdown
      try {
        const floorsResponse = await apiClient.getFloors(restaurantId);
        setFloors(floorsResponse?.floors || floorsResponse || []);
        const tablesResponse = await apiClient.getTables(restaurantId);
        setTables(tablesResponse?.tables || []);
      } catch { setFloors([]); setTables([]); }
    } catch (error) {
      console.error('Failed to load pricing settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const savePricingSettings = async () => {
    if (!selectedRestaurant?.id) return;
    setSaving(true);
    try {
      await apiClient.updatePricingSettings(selectedRestaurant.id, pricingSettings);
      showSuccess('Pricing settings saved!');
    } catch (error) {
      console.error('Failed to save pricing settings:', error);
      showError('Failed to save pricing settings');
    } finally {
      setSaving(false);
    }
  };

  // Floor & Table management helpers
  const getTablesForFloor = (floorName) => tables.filter(t => t.floor === floorName);

  const handleAddFloor = async () => {
    if (!newFloorName.trim() || !selectedRestaurant?.id) return;
    setAddingFloor(true);
    try {
      const response = await apiClient.createFloor(selectedRestaurant.id, {
        name: newFloorName.trim(),
        areaChargeType: 'none',
        areaChargeValue: 0,
      });
      setFloors(prev => [...prev, { ...response.floor, tables: [] }]);
      setNewFloorName('');
    } catch (err) {
      showError('Failed to add floor: ' + err.message);
    } finally {
      setAddingFloor(false);
    }
  };

  const handleDeleteFloor = (floorId, floorName) => {
    const floorTables = getTablesForFloor(floorName);
    const msg = floorTables.length > 0
      ? `Delete "${floorName}" and its ${floorTables.length} table(s)? This cannot be undone.`
      : `Delete floor "${floorName}"? This cannot be undone.`;
    setConfirmModal({
      open: true, title: 'Delete Floor', message: msg,
      onConfirm: async () => {
        setConfirmModal(prev => ({ ...prev, open: false }));
        try {
          await apiClient.deleteFloor(floorId, { restaurantId: selectedRestaurant.id });
          setFloors(prev => prev.filter(f => f.id !== floorId));
          setTables(prev => prev.filter(t => t.floor !== floorName));
        } catch (err) {
          showError('Failed to delete floor: ' + err.message);
        }
      }
    });
  };

  const handleAddTable = async (floorId, floorName) => {
    if (!newTableData.name.trim() || !selectedRestaurant?.id) return;
    setAddingTable(true);
    try {
      const response = await apiClient.createTable(selectedRestaurant.id, {
        name: newTableData.name.trim(),
        capacity: parseInt(newTableData.capacity) || 4,
        type: 'regular',
        floor: floorName,
        status: 'available',
      });
      setTables(prev => [...prev, response.table]);
      setNewTableData({ name: '', capacity: 4 });
      setAddingTableForFloor(null);
    } catch (err) {
      showError('Failed to add table: ' + err.message);
    } finally {
      setAddingTable(false);
    }
  };

  const confirmDeleteTable = async () => {
    if (!deleteTableReason.trim() || !deletingTableId) return;
    try {
      await apiClient.deleteTable(deletingTableId, selectedRestaurant?.id);
      setTables(prev => prev.filter(t => (t._id || t.id) !== deletingTableId));
      setDeletingTableId(null);
      setDeletingTableName('');
      setDeleteTableReason('');
    } catch (err) {
      showError('Failed to delete table: ' + err.message);
    }
  };

  // Multi-pricing rule helpers
  const handleEnableMultiPricing = (checked) => {
    setPricingSettings(prev => {
      const currentRules = prev.multiPricing?.rules || [];
      return {
        ...prev,
        multiPricing: {
          ...prev.multiPricing,
          enabled: checked,
          rules: checked && currentRules.length === 0 ? DEFAULT_RULES : currentRules
        }
      };
    });
  };

  const addCustomRule = () => {
    const newRule = {
      id: `rule_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
      name: '',
      type: 'dynamic',
      defaultMarkupType: 'none',
      defaultMarkupValue: 0,
      tableMappings: [],
      isActive: true,
      order: (pricingSettings.multiPricing?.rules || []).length
    };
    setPricingSettings(prev => ({
      ...prev,
      multiPricing: {
        ...prev.multiPricing,
        rules: [...(prev.multiPricing?.rules || []), newRule]
      }
    }));
  };

  const updateRule = (index, field, value) => {
    setPricingSettings(prev => ({
      ...prev,
      multiPricing: {
        ...prev.multiPricing,
        rules: prev.multiPricing.rules.map((r, i) => i === index ? { ...r, [field]: value } : r)
      }
    }));
  };

  const removeRule = (index) => {
    setPricingSettings(prev => ({
      ...prev,
      multiPricing: {
        ...prev.multiPricing,
        rules: prev.multiPricing.rules.filter((_, i) => i !== index)
      }
    }));
  };

  // Zone pricing helpers
  const addZone = () => {
    const newZone = { id: `zone_${Date.now()}`, name: '', sectionMatch: '', markupType: 'percentage', markupValue: 0, isActive: true };
    setPricingSettings(prev => ({
      ...prev,
      zonePricing: { ...prev.zonePricing, zones: [...(prev.zonePricing?.zones || []), newZone] }
    }));
  };

  const updateZone = (index, field, value) => {
    setPricingSettings(prev => ({
      ...prev,
      zonePricing: { ...prev.zonePricing, zones: prev.zonePricing.zones.map((z, i) => i === index ? { ...z, [field]: value } : z) }
    }));
  };

  const removeZone = (index) => {
    setPricingSettings(prev => ({
      ...prev,
      zonePricing: { ...prev.zonePricing, zones: prev.zonePricing.zones.filter((_, i) => i !== index) }
    }));
  };

  // Grouping helpers — categorize rules by channel
  const allRules = pricingSettings.multiPricing?.rules || [];
  const DINEIN_NAMES = ['dine-in', 'dine in', 'dinein'];
  // Rules named like a custom order type (GLOVO, UBER…) are that order type's prices, not a dine-in
  // area — shown in their own section (set up from Admin → Order Types → Own prices).
  const orderTypeRules = allRules.filter(r => isOrderTypeRule(r, selectedRestaurant?.posSettings) && !(r.tableMappings || []).length);
  const dineInZoneRules = allRules.filter(r => {
    const name = (r.name || '').toLowerCase().trim();
    return !TAKEAWAY_NAMES.includes(name) && !DELIVERY_NAMES.includes(name) && !DINEIN_NAMES.includes(name) && !orderTypeRules.includes(r);
  });
  const takeawayRule = allRules.find(r => TAKEAWAY_NAMES.includes((r.name || '').toLowerCase().trim()));
  const deliveryRule = allRules.find(r => DELIVERY_NAMES.includes((r.name || '').toLowerCase().trim()));
  const getRuleIndex = (ruleId) => allRules.findIndex(r => r.id === ruleId);

  // Enable/create a channel rule (takeaway or delivery) when toggled on
  const enableChannelRule = (channelNames, defaultName, defaultId) => {
    const existing = allRules.find(r => channelNames.includes((r.name || '').toLowerCase().trim()));
    if (existing) {
      updateRule(getRuleIndex(existing.id), 'isActive', true);
    } else {
      setPricingSettings(prev => ({
        ...prev,
        multiPricing: {
          ...prev.multiPricing,
          rules: [...(prev.multiPricing?.rules || []), {
            id: defaultId,
            name: defaultName,
            type: 'fixed',
            defaultMarkupType: 'none',
            defaultMarkupValue: 0,
            tableMappings: [],
            isActive: true,
            order: (prev.multiPricing?.rules || []).length
          }]
        }
      }));
    }
  };

  const disableChannelRule = (channelNames) => {
    const existing = allRules.find(r => channelNames.includes((r.name || '').toLowerCase().trim()));
    if (existing) {
      updateRule(getRuleIndex(existing.id), 'isActive', false);
    }
  };

  useEffect(() => {
    if (selectedRestaurant?.id) {
      loadPricingSettings(selectedRestaurant.id);
    }
  }, [selectedRestaurant?.id]);

  return (
    <div>
      <PricingNotifications />
      <ConfirmModal open={confirmModal.open} title={confirmModal.title} message={confirmModal.message} onConfirm={confirmModal.onConfirm} onCancel={() => setConfirmModal(prev => ({ ...prev, open: false }))} />

      {initialLoading && restaurants.length === 0 && <AdminTabSkeleton variant="single" />}

      {!(initialLoading && restaurants.length === 0) && (<>
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#1f2937', margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FaSlidersH size={20} />
          Pricing Rules
        </h2>
        <p style={{ color: '#6b7280', margin: 0, fontSize: '14px' }}>
          Configure multi-tier pricing (AC/Non-AC/Takeaway) and zone surcharges
        </p>
      </div>

      {/* Restaurant Selection */}
      <div style={{ marginBottom: '24px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#374151', marginBottom: '10px' }}>Select Restaurant</h3>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {restaurants.map((restaurant) => (
            <button
              key={restaurant.id}
              onClick={() => setSelectedRestaurant(restaurant)}
              style={{
                backgroundColor: selectedRestaurant?.id === restaurant.id ? '#111827' : 'white',
                color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                padding: '6px 14px', borderRadius: '8px', fontWeight: 500, fontSize: '13px',
                border: selectedRestaurant?.id === restaurant.id ? '1px solid #111827' : '1px solid #e5e7eb',
                cursor: 'pointer', transition: 'all 0.2s'
              }}
            >
              <FaStore size={12} style={{ marginRight: '6px' }} />
              {restaurant.name}
            </button>
          ))}
        </div>
      </div>

      {selectedRestaurant && !loading && (
        <div>
          {/* ── Floors & Tables Overview ── */}
          <div style={{ marginBottom: '24px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: showFloorManager ? '16px' : 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '8px', background: 'linear-gradient(135deg, #3b82f6, #6366f1)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FaLayerGroup size={14} color="white" />
                </div>
                <div>
                  <h3 style={{ fontSize: '15px', fontWeight: '600', color: '#1f2937', margin: 0 }}>Floors & Tables</h3>
                  <p style={{ fontSize: '12px', color: '#6b7280', margin: '2px 0 0 0' }}>
                    {floors.length} floor{floors.length !== 1 ? 's' : ''} · {tables.length} table{tables.length !== 1 ? 's' : ''}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowFloorManager(!showFloorManager)}
                style={{
                  padding: '6px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 600,
                  border: '1px solid #d1d5db', background: showFloorManager ? '#1f2937' : 'white',
                  color: showFloorManager ? 'white' : '#374151', cursor: 'pointer', transition: 'all 0.15s',
                  display: 'flex', alignItems: 'center', gap: '5px'
                }}
              >
                <FaChair size={11} />
                {showFloorManager ? 'Close' : 'Manage'}
              </button>
            </div>

            {showFloorManager && (
              <div>
                {/* Add Floor Row */}
                <div style={{
                  display: 'flex', gap: '8px', marginBottom: '16px', padding: '12px',
                  background: 'white', borderRadius: '8px', border: '1px solid #e5e7eb'
                }}>
                  <input
                    type="text"
                    value={newFloorName}
                    onChange={e => setNewFloorName(e.target.value)}
                    placeholder="New floor name (e.g. Terrace, AC Hall)"
                    onKeyDown={e => e.key === 'Enter' && handleAddFloor()}
                    style={{
                      flex: 1, padding: '8px 12px', borderRadius: '6px', border: '1px solid #d1d5db',
                      fontSize: '13px', outline: 'none'
                    }}
                    onFocus={e => e.target.style.borderColor = '#6366f1'}
                    onBlur={e => e.target.style.borderColor = '#d1d5db'}
                  />
                  <button
                    onClick={handleAddFloor}
                    disabled={!newFloorName.trim() || addingFloor}
                    style={{
                      padding: '8px 16px', borderRadius: '6px', fontSize: '12px', fontWeight: 600,
                      border: 'none', background: newFloorName.trim() ? '#3b82f6' : '#e5e7eb',
                      color: newFloorName.trim() ? 'white' : '#9ca3af', cursor: newFloorName.trim() ? 'pointer' : 'default',
                      display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap'
                    }}
                  >
                    <FaPlus size={10} />
                    {addingFloor ? 'Adding...' : 'Add Floor'}
                  </button>
                </div>

                {/* Floor Cards */}
                {floors.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '30px 20px', color: '#9ca3af' }}>
                    <FaLayerGroup size={28} style={{ marginBottom: '8px', opacity: 0.5 }} />
                    <p style={{ fontSize: '13px', margin: 0 }}>No floors yet. Add your first floor above.</p>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {floors.map(floor => {
                      const floorTables = getTablesForFloor(floor.name);
                      const isAddingHere = addingTableForFloor === floor.id;
                      return (
                        <div key={floor.id} style={{
                          background: 'white', borderRadius: '10px', border: '1px solid #e5e7eb',
                          overflow: 'hidden'
                        }}>
                          {/* Floor Header */}
                          <div style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '10px 14px', borderBottom: '1px solid #f3f4f6'
                          }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                              <FaBuilding size={12} color="#6366f1" />
                              <span style={{ fontWeight: 600, fontSize: '13px', color: '#1f2937' }}>{floor.name}</span>
                              <span style={{
                                fontSize: '11px', background: '#f3f4f6', color: '#6b7280',
                                padding: '2px 8px', borderRadius: '10px', fontWeight: 500
                              }}>
                                {floorTables.length} table{floorTables.length !== 1 ? 's' : ''}
                              </span>
                              {floor.areaChargeType && floor.areaChargeType !== 'none' && (
                                <span style={{
                                  fontSize: '10px', background: '#ede9fe', color: '#7c3aed',
                                  padding: '2px 6px', borderRadius: '8px', fontWeight: 600
                                }}>
                                  {floor.areaChargeType === 'percentage' ? `+${floor.areaChargeValue}%` : `+${formatCurrency(floor.areaChargeValue)}`}
                                </span>
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <button
                                onClick={() => {
                                  setAddingTableForFloor(isAddingHere ? null : floor.id);
                                  setNewTableData({ name: '', capacity: 4 });
                                }}
                                style={{
                                  padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 600,
                                  border: '1px solid #d1d5db', background: isAddingHere ? '#f3f4f6' : 'white',
                                  color: '#374151', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px'
                                }}
                              >
                                <FaPlus size={9} />
                                Table
                              </button>
                              <button
                                onClick={() => handleDeleteFloor(floor.id, floor.name)}
                                style={{
                                  padding: '4px 6px', borderRadius: '6px', border: '1px solid #fee2e2',
                                  background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center'
                                }}
                                title="Delete floor"
                              >
                                <FaTrash size={11} color="#ef4444" />
                              </button>
                            </div>
                          </div>

                          {/* Tables */}
                          <div style={{ padding: '10px 14px' }}>
                            {floorTables.length === 0 ? (
                              <p style={{ fontSize: '12px', color: '#9ca3af', margin: 0, fontStyle: 'italic' }}>No tables on this floor</p>
                            ) : (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {floorTables.map(table => (
                                  <div key={table._id || table.id} style={{
                                    display: 'flex', alignItems: 'center', gap: '4px',
                                    padding: '4px 8px', borderRadius: '6px', fontSize: '12px',
                                    background: '#f9fafb', border: '1px solid #e5e7eb', color: '#374151'
                                  }}>
                                    <FaChair size={9} color="#9ca3af" />
                                    <span style={{ fontWeight: 500 }}>{table.name}</span>
                                    <span style={{ fontSize: '10px', color: '#9ca3af' }}>({table.capacity})</span>
                                    <button
                                      onClick={() => {
                                        setDeletingTableId(table._id || table.id);
                                        setDeletingTableName(table.name);
                                        setDeleteTableReason('');
                                      }}
                                      style={{
                                        background: 'none', border: 'none', cursor: 'pointer',
                                        padding: '0 2px', display: 'flex', alignItems: 'center',
                                        opacity: 0.4, transition: 'opacity 0.15s'
                                      }}
                                      onMouseEnter={e => e.currentTarget.style.opacity = '1'}
                                      onMouseLeave={e => e.currentTarget.style.opacity = '0.4'}
                                      title="Delete table"
                                    >
                                      <FaTimes size={9} color="#ef4444" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            {/* Inline Add Table Form */}
                            {isAddingHere && (
                              <div style={{
                                display: 'flex', gap: '6px', marginTop: '10px', padding: '10px',
                                background: '#f9fafb', borderRadius: '6px', border: '1px solid #e5e7eb', alignItems: 'center'
                              }}>
                                <input
                                  type="text"
                                  value={newTableData.name}
                                  onChange={e => setNewTableData(p => ({ ...p, name: e.target.value }))}
                                  placeholder="Table name (e.g. T1)"
                                  onKeyDown={e => e.key === 'Enter' && handleAddTable(floor.id, floor.name)}
                                  style={{
                                    flex: 1, padding: '6px 10px', borderRadius: '6px', border: '1px solid #d1d5db',
                                    fontSize: '12px', outline: 'none', minWidth: 0
                                  }}
                                  onFocus={e => e.target.style.borderColor = '#6366f1'}
                                  onBlur={e => e.target.style.borderColor = '#d1d5db'}
                                  autoFocus
                                />
                                <input
                                  type="number"
                                  value={newTableData.capacity}
                                  onChange={e => setNewTableData(p => ({ ...p, capacity: e.target.value }))}
                                  min="1"
                                  style={{
                                    width: '60px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #d1d5db',
                                    fontSize: '12px', outline: 'none', textAlign: 'center'
                                  }}
                                  title="Capacity"
                                />
                                <button
                                  onClick={() => handleAddTable(floor.id, floor.name)}
                                  disabled={!newTableData.name.trim() || addingTable}
                                  style={{
                                    padding: '6px 12px', borderRadius: '6px', fontSize: '11px', fontWeight: 600,
                                    border: 'none', background: newTableData.name.trim() ? '#3b82f6' : '#e5e7eb',
                                    color: newTableData.name.trim() ? 'white' : '#9ca3af',
                                    cursor: newTableData.name.trim() ? 'pointer' : 'default', whiteSpace: 'nowrap'
                                  }}
                                >
                                  {addingTable ? '...' : 'Add'}
                                </button>
                                <button
                                  onClick={() => setAddingTableForFloor(null)}
                                  style={{
                                    padding: '6px', borderRadius: '6px', border: '1px solid #e5e7eb',
                                    background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center'
                                  }}
                                >
                                  <FaTimes size={10} color="#6b7280" />
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Delete Table Reason Modal */}
          {deletingTableId && typeof document !== 'undefined' && createPortal(
            <div style={{
              position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
              background: 'rgba(0,0,0,0.4)', zIndex: 10002,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
            }}
              onClick={() => { setDeletingTableId(null); setDeleteTableReason(''); }}
            >
              <div
                onClick={e => e.stopPropagation()}
                style={{
                  background: 'white', borderRadius: '14px', padding: '24px', width: '380px',
                  maxWidth: '90vw', boxShadow: '0 20px 60px rgba(0,0,0,0.2)'
                }}
              >
                <h3 style={{ fontSize: '15px', fontWeight: 700, color: '#1f2937', margin: '0 0 4px 0' }}>
                  Delete Table &ldquo;{deletingTableName}&rdquo;?
                </h3>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 14px 0' }}>
                  Please provide a reason for removing this table.
                </p>
                <textarea
                  value={deleteTableReason}
                  onChange={e => setDeleteTableReason(e.target.value)}
                  placeholder="e.g. Table damaged, area restructured, duplicate entry..."
                  rows={3}
                  autoFocus
                  style={{
                    width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db',
                    fontSize: '13px', resize: 'none', outline: 'none', boxSizing: 'border-box',
                    fontFamily: 'inherit'
                  }}
                  onFocus={e => e.target.style.borderColor = '#ef4444'}
                  onBlur={e => e.target.style.borderColor = '#d1d5db'}
                />
                <div style={{ display: 'flex', gap: '8px', marginTop: '14px', justifyContent: 'flex-end' }}>
                  <button
                    onClick={() => { setDeletingTableId(null); setDeleteTableReason(''); }}
                    style={{
                      padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 500,
                      border: '1px solid #d1d5db', background: 'white', color: '#374151', cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={confirmDeleteTable}
                    disabled={!deleteTableReason.trim()}
                    style={{
                      padding: '8px 16px', borderRadius: '8px', fontSize: '13px', fontWeight: 600,
                      border: 'none', background: deleteTableReason.trim() ? '#ef4444' : '#fca5a5',
                      color: 'white', cursor: deleteTableReason.trim() ? 'pointer' : 'default'
                    }}
                  >
                    Delete Table
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}

          {/* ── Multi-Tier Pricing Section ── */}
          <div style={{ marginBottom: '32px', padding: '20px', backgroundColor: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: 600, color: '#374151', marginBottom: '8px' }}>
                <input
                  type="checkbox"
                  checked={pricingSettings.multiPricing?.enabled || false}
                  onChange={(e) => handleEnableMultiPricing(e.target.checked)}
                  style={{ width: '18px', height: '18px' }}
                />
                Enable Multi-Tier Pricing
              </label>
              <p style={{ color: '#6b7280', fontSize: '13px', margin: 0 }}>
                Set different prices for dine-in zones (AC, Non-AC, etc.), takeaway, and delivery. Prices auto-apply based on table/floor mapping.
              </p>
            </div>

            {pricingSettings.multiPricing?.enabled && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>

                {/* ━━━ ORDER TYPE PRICES (custom order types: GLOVO / BOLT / UBER…) ━━━ */}
                {orderTypeRules.length > 0 && (
                  <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px 16px', background: '#fff' }}>
                    <div style={{ fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>🛵 Order type prices
                      <span style={{ fontSize: '11px', fontWeight: 500, color: '#6b7280', marginLeft: '8px', backgroundColor: '#f1f5f9', padding: '2px 8px', borderRadius: '10px' }}>
                        {orderTypeRules.filter(r => r.isActive !== false).length} on
                      </span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#6b7280', margin: '2px 0 10px' }}>
                      Your own order types with their own item prices. Set the prices per item in Menu → Edit item → Channel Prices (empty = Dine-In price). Names follow the order type — rename or remove it in Admin → Order Types.
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      {orderTypeRules.map(rule => {
                        const index = getRuleIndex(rule.id);
                        return (
                          <label key={rule.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', color: '#374151' }}>
                            <input type="checkbox" checked={rule.isActive !== false} onChange={(e) => updateRule(index, 'isActive', e.target.checked)} style={{ width: 16, height: 16 }} />
                            <b>{rule.name}</b>
                            <span style={{ fontSize: '11.5px', color: '#9ca3af' }}>{rule.isActive !== false ? 'own prices on' : 'off — uses normal prices'}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* ━━━ SECTION 1: DINE-IN ZONES ━━━ */}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{
                    padding: '12px 16px', background: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '18px' }}>🍽️</span>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>
                          Dine-In Zones
                          <span style={{
                            fontSize: '11px', fontWeight: 500, color: '#6b7280', marginLeft: '8px',
                            backgroundColor: '#f1f5f9', padding: '2px 8px', borderRadius: '10px'
                          }}>
                            {dineInZoneRules.filter(r => r.isActive).length} active
                          </span>
                        </div>
                        <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '1px' }}>
                          Per-item prices by area. Set prices on Menu page.
                        </div>
                      </div>
                    </div>
                  </div>

                  <div style={{ padding: '0 16px 14px' }}>
                    {/* Zone rows */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                      {dineInZoneRules.map((rule) => {
                        const index = getRuleIndex(rule.id);
                        const selectedFloors = (rule.tableMappings || []);
                        const availableFloors = floors.filter(f => {
                          if (selectedFloors.includes(f.name)) return false;
                          const usedByOther = allRules.find(r => r.id !== rule.id && (r.tableMappings || []).includes(f.name));
                          return !usedByOther;
                        });
                        return (
                        <div key={rule.id} style={{
                          display: 'flex', alignItems: 'center', gap: '8px',
                          padding: '6px 10px', backgroundColor: rule.isActive ? '#fff' : '#fafafa',
                          border: '1px solid #e2e8f0', borderRadius: '8px',
                          opacity: rule.isActive ? 1 : 0.5
                        }}>
                          <input
                            type="checkbox"
                            checked={rule.isActive}
                            onChange={() => updateRule(index, 'isActive', !rule.isActive)}
                            style={{ width: '15px', height: '15px', flexShrink: 0 }}
                          />
                          {rule.type === 'dynamic' ? (
                            <input
                              type="text"
                              value={rule.name}
                              onChange={(e) => updateRule(index, 'name', e.target.value)}
                              placeholder="Zone name"
                              style={{
                                padding: '4px 8px', borderRadius: '5px', border: '1px solid #e2e8f0',
                                fontSize: '13px', fontWeight: 600, color: '#1f2937', background: 'white',
                                width: '120px', flexShrink: 0, boxSizing: 'border-box'
                              }}
                            />
                          ) : (
                            <span style={{ fontSize: '13px', fontWeight: 600, color: rule.isActive ? '#1f2937' : '#9ca3af', width: '120px', flexShrink: 0 }}>
                              {rule.name}
                            </span>
                          )}
                          {/* Selected floor chips + dropdown */}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center', flex: 1 }}>
                            {selectedFloors.map(floorName => (
                              <span key={floorName} style={{
                                display: 'inline-flex', alignItems: 'center', gap: '2px', fontSize: '11px',
                                padding: '2px 5px 2px 8px', borderRadius: '10px',
                                backgroundColor: '#f5f3ff', border: '1px solid #8b5cf6',
                                color: '#7c3aed', fontWeight: 600
                              }}>
                                {floorName}
                                <button
                                  onClick={() => {
                                    const updated = selectedFloors.filter(m => m !== floorName);
                                    updateRule(index, 'tableMappings', updated);
                                  }}
                                  style={{ background: 'none', border: 'none', color: '#7c3aed', cursor: 'pointer', padding: '0 1px', fontSize: '13px', lineHeight: 1 }}
                                >&times;</button>
                              </span>
                            ))}
                            {availableFloors.length > 0 && (
                              <select
                                value=""
                                onChange={(e) => {
                                  if (e.target.value) {
                                    const updated = [...selectedFloors, e.target.value];
                                    updateRule(index, 'tableMappings', updated);
                                  }
                                }}
                                style={{
                                  padding: '2px 4px', borderRadius: '5px', border: '1px solid #e2e8f0',
                                  fontSize: '11px', color: '#6b7280', background: '#f9fafb', cursor: 'pointer'
                                }}
                              >
                                <option value="">+ Floor</option>
                                {availableFloors.map(f => (
                                  <option key={f.id || f.name} value={f.name}>{f.name}</option>
                                ))}
                              </select>
                            )}
                            {floors.length === 0 && (
                              <span style={{ fontSize: '11px', color: '#9ca3af' }}>No floors configured</span>
                            )}
                          </div>
                          {rule.type === 'dynamic' ? (
                            <button
                              onClick={() => removeRule(index)}
                              style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '2px', flexShrink: 0 }}
                            >
                              <FaTrash size={11} />
                            </button>
                          ) : <span style={{ width: '15px', flexShrink: 0 }} />}
                        </div>
                        );
                      })}
                    </div>

                    <button
                      onClick={addCustomRule}
                      style={{
                        backgroundColor: '#f1f5f9', color: '#475569', padding: '5px 12px', borderRadius: '6px',
                        fontWeight: '600', fontSize: '12px', border: '1px dashed #cbd5e1', cursor: 'pointer',
                        display: 'inline-flex', alignItems: 'center', gap: '5px'
                      }}
                    >
                      <FaPlus size={9} />
                      Add Zone
                    </button>

                    {/* Simple Surcharge Toggle */}
                    <div style={{ marginTop: '12px', padding: '10px 12px', backgroundColor: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                      <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={pricingSettings.zonePricing?.enabled || false}
                          onChange={(e) => setPricingSettings(prev => ({
                            ...prev,
                            zonePricing: { ...prev.zonePricing, enabled: e.target.checked }
                          }))}
                          style={{ width: '15px', height: '15px' }}
                        />
                        Use simple surcharge instead
                      </label>
                      <p style={{ fontSize: '11px', color: '#6b7280', margin: '3px 0 0 23px' }}>
                        Flat amount or % on entire bill per floor, instead of per-item prices.
                      </p>

                      {pricingSettings.zonePricing?.enabled && (
                        <div style={{ marginTop: '10px', marginLeft: '23px' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: '#475569' }}>Surcharge Zones</span>
                            <button onClick={addZone} style={{
                              backgroundColor: '#10b981', color: 'white', padding: '3px 10px', borderRadius: '6px',
                              fontWeight: '600', fontSize: '11px', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px'
                            }}>
                              <FaPlus size={9} /> Add
                            </button>
                          </div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            {(pricingSettings.zonePricing?.zones || []).map((zone, zoneIndex) => (
                              <div key={zone.id} style={{
                                display: 'flex', alignItems: 'center', gap: '8px',
                                backgroundColor: 'white', border: '1px solid #e2e8f0', borderRadius: '6px', padding: '6px 10px'
                              }}>
                                <input type="checkbox" checked={zone.isActive} onChange={() => updateZone(zoneIndex, 'isActive', !zone.isActive)} style={{ width: '14px', height: '14px', flexShrink: 0 }} />
                                <input type="text" value={zone.name} onChange={(e) => updateZone(zoneIndex, 'name', e.target.value)} placeholder="Name"
                                  style={{ width: '90px', padding: '4px 7px', borderRadius: '5px', border: '1px solid #d1d5db', fontSize: '12px', boxSizing: 'border-box', flexShrink: 0 }} />
                                <select value={zone.sectionMatch || ''} onChange={(e) => updateZone(zoneIndex, 'sectionMatch', e.target.value)}
                                  style={{ width: '100px', padding: '4px 7px', borderRadius: '5px', border: '1px solid #d1d5db', fontSize: '12px', boxSizing: 'border-box', flexShrink: 0 }}>
                                  <option value="">Floor</option>
                                  {floors.map(floor => (
                                    <option key={floor.id || floor.name} value={floor.name}>{floor.name}</option>
                                  ))}
                                </select>
                                <select value={zone.markupType} onChange={(e) => updateZone(zoneIndex, 'markupType', e.target.value)}
                                  style={{ width: '60px', padding: '4px 5px', borderRadius: '5px', border: '1px solid #d1d5db', fontSize: '12px', boxSizing: 'border-box', flexShrink: 0 }}>
                                  <option value="percentage">%</option>
                                  <option value="flat">Flat</option>
                                </select>
                                <input type="number" value={zone.markupValue} onChange={(e) => updateZone(zoneIndex, 'markupValue', parseFloat(e.target.value) || 0)} min="0" placeholder="0"
                                  style={{ width: '60px', padding: '4px 7px', borderRadius: '5px', border: '1px solid #d1d5db', fontSize: '12px', boxSizing: 'border-box', flexShrink: 0 }} />
                                <button onClick={() => removeZone(zoneIndex)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '2px', flexShrink: 0 }}>
                                  <FaTrash size={11} />
                                </button>
                              </div>
                            ))}
                            {(pricingSettings.zonePricing?.zones || []).length === 0 && (
                              <p style={{ fontSize: '11px', color: '#94a3b8', margin: 0, textAlign: 'center', padding: '8px' }}>
                                No surcharge zones yet. Click &quot;+ Add&quot; to create one.
                              </p>
                            )}
                          </div>
                        </div>
                      )}
                    </div>

                    <p style={{ fontSize: '11px', color: '#6b7280', marginTop: '12px', marginBottom: 0 }}>
                      Set per-item zone prices on the Menu page. Items without a custom price use the base price.
                    </p>
                  </div>
                </div>

                {/* ━━━ SECTION 2: TAKEAWAY ━━━ */}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{
                    padding: '12px 16px', background: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '18px' }}>🥡</span>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>Takeaway</div>
                        <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '1px' }}>
                          {takeawayRule?.isActive ? 'Custom pricing enabled' : 'Uses base price'}
                        </div>
                      </div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <span style={{ fontSize: '12px', fontWeight: 500, color: '#6b7280' }}>Different prices</span>
                      <div
                        onClick={() => {
                          if (takeawayRule?.isActive) {
                            disableChannelRule(TAKEAWAY_NAMES);
                          } else {
                            enableChannelRule(TAKEAWAY_NAMES, 'Takeaway', 'rule_takeaway');
                          }
                        }}
                        style={{
                          width: '36px', height: '20px', borderRadius: '10px', cursor: 'pointer',
                          backgroundColor: takeawayRule?.isActive ? '#10b981' : '#d1d5db',
                          position: 'relative', transition: 'background-color 0.2s'
                        }}
                      >
                        <div style={{
                          width: '16px', height: '16px', borderRadius: '50%', backgroundColor: 'white',
                          position: 'absolute', top: '2px',
                          left: takeawayRule?.isActive ? '18px' : '2px',
                          transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.15)'
                        }} />
                      </div>
                    </label>
                  </div>

                  {takeawayRule?.isActive && (() => {
                    const tIdx = getRuleIndex(takeawayRule.id);
                    return (
                      <div style={{ padding: '0 16px 14px', borderTop: '1px solid #f1f5f9' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                          <label style={{ fontSize: '12px', fontWeight: '500', color: '#374151' }}>Default Markup</label>
                          <select
                            value={takeawayRule.defaultMarkupType}
                            onChange={(e) => updateRule(tIdx, 'defaultMarkupType', e.target.value)}
                            style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px' }}
                          >
                            <option value="none">None (per-item only)</option>
                            <option value="percentage">% markup on base</option>
                            <option value="flat">Flat amount added</option>
                          </select>
                          {takeawayRule.defaultMarkupType !== 'none' && (
                            <input
                              type="number"
                              value={takeawayRule.defaultMarkupValue}
                              onChange={(e) => updateRule(tIdx, 'defaultMarkupValue', parseFloat(e.target.value) || 0)}
                              style={{ width: '70px', padding: '5px 8px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px' }}
                              placeholder="0"
                            />
                          )}
                        </div>
                        <p style={{ fontSize: '11px', color: '#94a3b8', margin: '6px 0 0' }}>
                          Set per-item takeaway prices on the Menu page. Uses base price if not set.
                        </p>
                      </div>
                    );
                  })()}
                </div>

                {/* ━━━ SECTION 3: DELIVERY ━━━ */}
                <div style={{ border: '1px solid #e2e8f0', borderRadius: '10px', overflow: 'hidden' }}>
                  <div style={{
                    padding: '12px 16px', background: '#fff',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '18px' }}>🛵</span>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>Delivery</div>
                        <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '1px' }}>
                          {deliveryRule?.isActive ? 'Custom pricing enabled' : 'Uses base price'}
                        </div>
                      </div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                      <span style={{ fontSize: '12px', fontWeight: 500, color: '#6b7280' }}>Different prices</span>
                      <div
                        onClick={() => {
                          if (deliveryRule?.isActive) {
                            disableChannelRule(DELIVERY_NAMES);
                          } else {
                            enableChannelRule(DELIVERY_NAMES, 'Delivery', 'rule_delivery');
                          }
                        }}
                        style={{
                          width: '36px', height: '20px', borderRadius: '10px', cursor: 'pointer',
                          backgroundColor: deliveryRule?.isActive ? '#10b981' : '#d1d5db',
                          position: 'relative', transition: 'background-color 0.2s'
                        }}
                      >
                        <div style={{
                          width: '16px', height: '16px', borderRadius: '50%', backgroundColor: 'white',
                          position: 'absolute', top: '2px',
                          left: deliveryRule?.isActive ? '18px' : '2px',
                          transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.15)'
                        }} />
                      </div>
                    </label>
                  </div>

                  {deliveryRule?.isActive && (() => {
                    const dIdx = getRuleIndex(deliveryRule.id);
                    return (
                      <div style={{ padding: '0 16px 14px', borderTop: '1px solid #f1f5f9' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                          <label style={{ fontSize: '12px', fontWeight: '500', color: '#374151' }}>Default Markup</label>
                          <select
                            value={deliveryRule.defaultMarkupType}
                            onChange={(e) => updateRule(dIdx, 'defaultMarkupType', e.target.value)}
                            style={{ padding: '5px 8px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px' }}
                          >
                            <option value="none">None (per-item only)</option>
                            <option value="percentage">% markup on base</option>
                            <option value="flat">Flat amount added</option>
                          </select>
                          {deliveryRule.defaultMarkupType !== 'none' && (
                            <input
                              type="number"
                              value={deliveryRule.defaultMarkupValue}
                              onChange={(e) => updateRule(dIdx, 'defaultMarkupValue', parseFloat(e.target.value) || 0)}
                              style={{ width: '70px', padding: '5px 8px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px' }}
                              placeholder="0"
                            />
                          )}
                        </div>
                        <p style={{ fontSize: '11px', color: '#94a3b8', margin: '6px 0 0' }}>
                          Set per-item delivery prices on the Menu page. Uses base price if not set.
                        </p>
                      </div>
                    );
                  })()}
                </div>

              </div>
            )}
          </div>

          {/* Save Button */}
          <button
            onClick={savePricingSettings}
            disabled={saving}
            style={{
              backgroundColor: '#ef4444', color: 'white', padding: '12px 24px', borderRadius: '10px',
              fontWeight: '600', fontSize: '14px', border: 'none',
              cursor: saving ? 'not-allowed' : 'pointer',
              display: 'flex', alignItems: 'center', gap: '8px',
              opacity: saving ? 0.6 : 1
            }}
          >
            {saving ? <FaSpinner size={14} className="animate-spin" /> : <FaSave size={14} />}
            {saving ? 'Saving...' : 'Save Pricing Settings'}
          </button>
        </div>
      )}

      {loading && (
        <div style={{ textAlign: 'center', padding: '40px' }}>
          <FaSpinner size={24} style={{ animation: 'spin 1s linear infinite' }} />
          <p style={{ color: '#6b7280', marginTop: '8px' }}>Loading pricing settings...</p>
        </div>
      )}

      {!selectedRestaurant && (
        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#6b7280' }}>
          <FaStore size={48} style={{ marginBottom: '16px', opacity: 0.5 }} />
          <p style={{ fontSize: '16px', margin: 0 }}>Please select a restaurant to manage pricing settings</p>
        </div>
      )}
      </>)}
    </div>
  );
};

// Country-specific identity field definitions
const COUNTRY_IDENTITY_FIELDS = {
  IN: {
    label: 'India',
    fields: [
      { key: 'gstin', label: 'GSTIN (GST Number)', placeholder: '22AAAAA0000A1Z5', showKey: 'showGstOnInvoice', showLabel: 'Show GSTIN on Invoice', validation: /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/, hint: '15-character GST Identification Number', transform: v => v.toUpperCase() },
      { key: 'fssai', label: 'FSSAI License Number', placeholder: '10016011000001', showKey: 'showFssaiOnInvoice', showLabel: 'Show FSSAI on Invoice', validation: /^[0-9]{14}$/, hint: '14-digit FSSAI food safety license number' },
    ]
  },
  GB: {
    label: 'United Kingdom',
    fields: [
      { key: 'vatNumber', label: 'VAT Number', placeholder: 'GB 123 4567 89', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT Number on Invoice', hint: 'UK VAT Registration Number' },
    ]
  },
  US: {
    label: 'United States',
    fields: [
      { key: 'taxId', label: 'State Tax Permit Number', placeholder: 'State sales tax permit', showKey: 'showTaxIdOnInvoice', showLabel: 'Show Tax Permit on Invoice', hint: 'State sales tax permit/registration number (varies by state)' },
    ]
  },
  CA: {
    label: 'Canada',
    fields: [
      { key: 'vatNumber', label: 'GST/HST Number', placeholder: '123456789RT0001', showKey: 'showTaxIdOnInvoice', showLabel: 'Show GST/HST Number on Invoice', hint: 'Business Number + RT + account number' },
    ]
  },
  AU: {
    label: 'Australia',
    fields: [
      { key: 'taxId', label: 'ABN (Australian Business Number)', placeholder: 'XX XXX XXX XXX', showKey: 'showTaxIdOnInvoice', showLabel: 'Show ABN on Invoice', hint: '11-digit Australian Business Number' },
    ]
  },
  AE: {
    label: 'UAE',
    fields: [
      { key: 'vatNumber', label: 'TRN (Tax Registration Number)', placeholder: '100XXXXXXXXX003', showKey: 'showTaxIdOnInvoice', showLabel: 'Show TRN on Invoice', hint: '15-digit Tax Registration Number' },
    ]
  },
  SA: {
    label: 'Saudi Arabia',
    fields: [
      { key: 'vatNumber', label: 'VAT TIN', placeholder: '15-digit VAT number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT TIN on Invoice', hint: '15-digit VAT Tax Identification Number' },
      { key: 'businessRegistrationNumber', label: 'Commercial Registration (CR) Number', placeholder: 'CR number', showKey: 'showTaxIdOnInvoice', hint: 'Mandatory CR number for invoicing' },
    ]
  },
  SG: {
    label: 'Singapore',
    fields: [
      { key: 'vatNumber', label: 'GST Registration Number', placeholder: 'M9XXXXXXX', showKey: 'showTaxIdOnInvoice', showLabel: 'Show GST Number on Invoice', hint: 'IRAS GST registration number' },
      { key: 'businessRegistrationNumber', label: 'UEN (Unique Entity Number)', placeholder: '202012345A', showKey: 'showTaxIdOnInvoice', hint: '9-10 character Unique Entity Number' },
    ]
  },
  MY: {
    label: 'Malaysia',
    fields: [
      { key: 'taxId', label: 'TIN (Tax Identification Number)', placeholder: 'TIN number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show TIN on Invoice', hint: 'Inland Revenue Board TIN' },
      { key: 'businessRegistrationNumber', label: 'SST Registration Number', placeholder: 'SST number', showKey: 'showTaxIdOnInvoice', hint: 'Sales & Service Tax registration' },
    ]
  },
  DE: {
    label: 'Germany',
    fields: [
      { key: 'vatNumber', label: 'USt-IdNr (VAT ID)', placeholder: 'DE123456789', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT ID on Invoice', hint: 'Umsatzsteuer-Identifikationsnummer' },
    ]
  },
  FR: {
    label: 'France',
    fields: [
      { key: 'vatNumber', label: 'TVA Number (VAT ID)', placeholder: 'FR12345678901', showKey: 'showTaxIdOnInvoice', showLabel: 'Show TVA Number on Invoice', hint: 'Taxe sur la Valeur Ajoutée ID' },
      { key: 'businessRegistrationNumber', label: 'SIRET Number', placeholder: '12345678901234', showKey: 'showTaxIdOnInvoice', hint: '14-digit SIRET business registration' },
    ]
  },
  KE: {
    label: 'Kenya',
    fields: [
      { key: 'vatNumber', label: 'KRA PIN (Tax PIN)', placeholder: 'P051234567X', showKey: 'showTaxIdOnInvoice', showLabel: 'Show KRA PIN on Invoice', hint: 'Kenya Revenue Authority PIN' },
    ]
  },
  QA: {
    label: 'Qatar',
    fields: [
      { key: 'vatNumber', label: 'Tax Registration Number', placeholder: 'Tax number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show Tax Number on Invoice', hint: 'Qatar tax registration number' },
      { key: 'businessRegistrationNumber', label: 'Commercial Registration (CR)', placeholder: 'CR number', showKey: 'showTaxIdOnInvoice', hint: 'Commercial registration number' },
    ]
  },
  BH: {
    label: 'Bahrain',
    fields: [
      { key: 'vatNumber', label: 'VAT Registration Number', placeholder: 'VAT number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT Number on Invoice', hint: 'Bahrain VAT registration number' },
      { key: 'businessRegistrationNumber', label: 'CR Number', placeholder: 'CR number', showKey: 'showTaxIdOnInvoice', hint: 'Commercial registration number' },
    ]
  },
  OM: {
    label: 'Oman',
    fields: [
      { key: 'vatNumber', label: 'VAT Registration Number', placeholder: 'VAT number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT Number on Invoice', hint: 'Oman VAT registration number' },
    ]
  },
  KW: {
    label: 'Kuwait',
    fields: [
      { key: 'businessRegistrationNumber', label: 'Commercial License Number', placeholder: 'License number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show License on Invoice', hint: 'Kuwait commercial license number' },
    ]
  },
  EG: {
    label: 'Egypt',
    fields: [
      { key: 'vatNumber', label: 'Tax Registration Number', placeholder: 'Tax reg number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show Tax Number on Invoice', hint: 'Egyptian Tax Authority registration number' },
    ]
  },
  NG: {
    label: 'Nigeria',
    fields: [
      { key: 'vatNumber', label: 'TIN (Tax Identification Number)', placeholder: 'TIN number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show TIN on Invoice', hint: 'Federal Inland Revenue Service TIN' },
    ]
  },
  ZA: {
    label: 'South Africa',
    fields: [
      { key: 'vatNumber', label: 'VAT Registration Number', placeholder: 'VAT number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show VAT Number on Invoice', hint: 'SARS VAT registration number' },
    ]
  },
  PK: {
    label: 'Pakistan',
    fields: [
      { key: 'vatNumber', label: 'NTN (National Tax Number)', placeholder: 'NTN number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show NTN on Invoice', hint: 'FBR National Tax Number' },
      { key: 'businessRegistrationNumber', label: 'STRN (Sales Tax Registration)', placeholder: 'STRN number', showKey: 'showTaxIdOnInvoice', hint: 'Sales Tax Registration Number' },
    ]
  },
  LK: {
    label: 'Sri Lanka',
    fields: [
      { key: 'vatNumber', label: 'TIN (Taxpayer Identification Number)', placeholder: 'TIN number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show TIN on Invoice', hint: 'Inland Revenue Department TIN' },
    ]
  },
  NZ: {
    label: 'New Zealand',
    fields: [
      { key: 'vatNumber', label: 'GST Number', placeholder: 'XX-XXX-XXX', showKey: 'showTaxIdOnInvoice', showLabel: 'Show GST Number on Invoice', hint: 'Inland Revenue GST registration' },
    ]
  },
  JP: {
    label: 'Japan',
    fields: [
      { key: 'vatNumber', label: 'Invoice Registration Number', placeholder: 'T + 13 digits', showKey: 'showTaxIdOnInvoice', showLabel: 'Show Registration on Invoice', hint: 'Qualified Invoice Issuer registration number' },
    ]
  },
};

// Default fields for countries not explicitly listed
const DEFAULT_IDENTITY_FIELDS = {
  label: 'Other',
  fields: [
    { key: 'vatNumber', label: 'Tax Registration Number', placeholder: 'Tax/VAT number', showKey: 'showTaxIdOnInvoice', showLabel: 'Show Tax Number on Invoice', hint: 'Your country\'s tax registration number' },
    { key: 'businessRegistrationNumber', label: 'Business Registration Number', placeholder: 'Business registration', showKey: 'showTaxIdOnInvoice', hint: 'Company/business registration number' },
  ]
};

// BusinessIdentitySettings removed — merged into TaxAndBusinessIdentity above

// Currency Management Component
const CurrencyManagement = ({ restaurants, selectedRestaurant, setSelectedRestaurant, initialLoading }) => {
  const [currencySettings, setCurrencySettings] = useState({
    countryCode: 'IN',
    currencyCode: 'INR',
    currencySymbol: '₹',
    symbolPosition: 'before',
    decimalPlaces: 2,
    thousandSeparator: ',',
    decimalSeparator: '.',
    locale: 'en-IN',
    taxLabel: 'Tax'
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);
  const { showSuccess, showError, NotificationContainer: CurrencyNotifications } = useNotification();

  const countries = getAllCountriesWithCurrency();
  const filteredCountries = countries.filter(c =>
    c.countryName.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.countryCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
    c.currencyCode.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const loadCurrencySettings = async (restaurantId) => {
    if (!restaurantId) return;

    setLoading(true);
    try {
      const response = await apiClient.getCurrencySettings(restaurantId);
      if (response.success && response.currencySettings) {
        setCurrencySettings(response.currencySettings);
      }
    } catch (error) {
      console.error('Error loading currency settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const saveCurrencySettings = async () => {
    if (!selectedRestaurant?.id) return;

    setSaving(true);
    try {
      const response = await apiClient.updateCurrencySettings(selectedRestaurant.id, currencySettings);
      if (response.success) {
        // Broadcast currency change to all pages via CurrencyContext
        window.dispatchEvent(new CustomEvent('currencyChanged', {
          detail: { settings: currencySettings }
        }));
        // Update localStorage cache so next page load / CurrencyContext init uses correct currency
        localStorage.setItem('currencySettings', JSON.stringify(currencySettings));
        // Sync localStorage so selectedRestaurant stays up to date
        try {
          const stored = JSON.parse(localStorage.getItem('selectedRestaurant') || 'null');
          if (stored) {
            stored.currencySettings = currencySettings;
            localStorage.setItem('selectedRestaurant', JSON.stringify(stored));
          }
        } catch {}
        const msg = response.taxSettingsUpdated
          ? 'Currency settings saved! Tax labels were automatically updated.'
          : 'Currency settings saved successfully!';
        showSuccess(msg);
      }
    } catch (error) {
      console.error('Error saving currency settings:', error);
      showError('Error saving currency settings');
    } finally {
      setSaving(false);
    }
  };

  const selectCountry = (countryCode) => {
    const countryData = getCurrencyByCountryCode(countryCode);
    setCurrencySettings({
      ...countryData,
      countryCode: countryData.countryCode,
      currencyCode: countryData.currencyCode,
      currencySymbol: countryData.currencySymbol,
      symbolPosition: countryData.symbolPosition,
      decimalPlaces: countryData.decimalPlaces,
      thousandSeparator: countryData.thousandSeparator,
      decimalSeparator: countryData.decimalSeparator,
      locale: countryData.locale,
      taxLabel: countryData.taxLabel
    });
    setShowDropdown(false);
    setSearchTerm('');
  };

  // Format preview amount
  const formatPreview = (amount) => {
    const num = parseFloat(amount);
    if (isNaN(num)) return '0';

    const fixed = num.toFixed(currencySettings.decimalPlaces || 2);
    const [intPart, decPart] = fixed.split('.');
    const sep = currencySettings.thousandSeparator || ',';
    const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, sep);
    const decSep = currencySettings.decimalSeparator || '.';
    const formattedNum = (currencySettings.decimalPlaces || 2) > 0
      ? `${formattedInt}${decSep}${decPart}`
      : formattedInt;

    const symbol = currencySettings.currencySymbol || '₹';
    return currencySettings.symbolPosition === 'after'
      ? `${formattedNum}${symbol}`
      : `${symbol}${formattedNum}`;
  };

  // Load settings when restaurant changes
  useEffect(() => {
    if (selectedRestaurant?.id) {
      loadCurrencySettings(selectedRestaurant.id);
    }
  }, [selectedRestaurant?.id]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (!e.target.closest('.currency-dropdown')) {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const selectedCountryData = countries.find(c => c.countryCode === currencySettings.countryCode);

  return (
    <div>
      <CurrencyNotifications />

      {initialLoading && restaurants.length === 0 && <AdminTabSkeleton variant="single" />}

      {!(initialLoading && restaurants.length === 0) && (<>
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#1f2937', margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FaMoneyBillWave size={20} />
          Currency Settings
        </h2>
        <p style={{ color: '#6b7280', margin: 0, fontSize: '14px' }}>
          Configure your restaurant&apos;s currency and number formatting
        </p>
      </div>

      {/* Restaurant Selection */}
      <div style={{ marginBottom: '24px' }}>
        <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#374151', marginBottom: '10px' }}>
          Select Restaurant
        </h3>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {restaurants.map((restaurant) => (
            <button
              key={restaurant.id}
              onClick={() => setSelectedRestaurant(restaurant)}
              style={{
                backgroundColor: selectedRestaurant?.id === restaurant.id ? '#111827' : 'white',
                color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                padding: '6px 14px',
                borderRadius: '8px',
                fontWeight: 500,
                fontSize: '13px',
                border: selectedRestaurant?.id === restaurant.id ? '1px solid #111827' : '1px solid #e5e7eb',
                cursor: 'pointer',
                transition: 'all 0.2s'
              }}
            >
              <FaStore size={12} style={{ marginRight: '6px' }} />
              {restaurant.name}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px 20px', color: '#6b7280' }}>
          <FaSpinner size={24} style={{ animation: 'spin 1s linear infinite', marginBottom: '12px' }} />
          <p>Loading currency settings...</p>
        </div>
      ) : selectedRestaurant ? (
        <div>
          {/* Country Selection */}
          <div style={{ marginBottom: '24px' }}>
            <label style={{ fontSize: '14px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '8px' }}>
              Country / Region
            </label>
            <div className="currency-dropdown" style={{ position: 'relative' }}>
              <button
                onClick={() => setShowDropdown(!showDropdown)}
                style={{
                  width: '100%',
                  padding: '12px 16px',
                  backgroundColor: '#f8fafc',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  fontSize: '14px',
                  textAlign: 'left',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}
              >
                <span>
                  {selectedCountryData ? (
                    <>
                      {selectedCountryData.countryName} ({selectedCountryData.currencyCode} - {selectedCountryData.currencySymbol})
                    </>
                  ) : (
                    'Select a country'
                  )}
                </span>
                <FaChevronDown size={12} style={{ color: '#6b7280' }} />
              </button>

              {showDropdown && (
                <div style={{
                  position: 'absolute',
                  top: '100%',
                  left: 0,
                  right: 0,
                  backgroundColor: 'white',
                  border: '1px solid #e2e8f0',
                  borderRadius: '8px',
                  boxShadow: '0 4px 12px rgba(0,0,0,0.1)',
                  zIndex: 1000,
                  maxHeight: '300px',
                  overflow: 'hidden'
                }}>
                  <div style={{ padding: '8px', borderBottom: '1px solid #e2e8f0' }}>
                    <input
                      type="text"
                      placeholder="Search countries..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      style={{
                        width: '100%',
                        padding: '8px 12px',
                        border: '1px solid #e2e8f0',
                        borderRadius: '6px',
                        fontSize: '14px',
                        outline: 'none'
                      }}
                      autoFocus
                    />
                  </div>
                  <div style={{ maxHeight: '240px', overflowY: 'auto' }}>
                    {filteredCountries.map((country) => (
                      <button
                        key={country.countryCode}
                        onClick={() => selectCountry(country.countryCode)}
                        style={{
                          width: '100%',
                          padding: '10px 16px',
                          backgroundColor: country.countryCode === currencySettings.countryCode ? '#fdf2f8' : 'transparent',
                          border: 'none',
                          textAlign: 'left',
                          cursor: 'pointer',
                          fontSize: '14px',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          borderBottom: '1px solid #f3f4f6'
                        }}
                      >
                        <span style={{ color: '#1f2937' }}>{country.countryName}</span>
                        <span style={{ color: '#6b7280', fontSize: '12px' }}>
                          {country.currencyCode} ({country.currencySymbol})
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Currency Preview */}
          <div style={{
            marginBottom: '24px',
            padding: '20px',
            backgroundColor: '#fdf2f8',
            borderRadius: '12px',
            border: '1px solid #f1f5f9'
          }}>
            <h4 style={{ fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '12px' }}>
              Preview
            </h4>
            <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap' }}>
              <div>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Small amount</p>
                <p style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {formatPreview(99.99)}
                </p>
              </div>
              <div>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Medium amount</p>
                <p style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {formatPreview(1234.50)}
                </p>
              </div>
              <div>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Large amount</p>
                <p style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {formatPreview(12345678.00)}
                </p>
              </div>
            </div>
          </div>

          {/* Advanced Settings */}
          <div style={{ marginBottom: '24px' }}>
            <h4 style={{ fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '12px' }}>
              Currency Details
            </h4>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: '16px'
            }}>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Currency Code</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.currencyCode}
                </p>
              </div>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Symbol</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.currencySymbol}
                </p>
              </div>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Symbol Position</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.symbolPosition === 'before' ? 'Before amount' : 'After amount'}
                </p>
              </div>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Decimal Places</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.decimalPlaces}
                </p>
              </div>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Tax Label</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.taxLabel}
                </p>
              </div>
              <div style={{ backgroundColor: '#f8fafc', padding: '12px', borderRadius: '8px' }}>
                <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 4px 0' }}>Locale</p>
                <p style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', margin: 0 }}>
                  {currencySettings.locale}
                </p>
              </div>
            </div>
          </div>

          {/* Save Button */}
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button
              onClick={saveCurrencySettings}
              disabled={saving}
              style={{
                backgroundColor: saving ? '#9ca3af' : '#ef4444',
                color: 'white',
                padding: '12px 24px',
                borderRadius: '8px',
                fontWeight: '600',
                fontSize: '14px',
                border: 'none',
                cursor: saving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                transition: 'all 0.2s'
              }}
            >
              {saving ? (
                <>
                  <FaSpinner size={14} style={{ animation: 'spin 1s linear infinite' }} />
                  Saving...
                </>
              ) : (
                <>
                  <FaSave size={14} />
                  Save Currency Settings
                </>
              )}
            </button>
          </div>
        </div>
      ) : (
        <div style={{
          textAlign: 'center',
          padding: '40px 20px',
          color: '#6b7280'
        }}>
          <FaStore size={48} style={{ marginBottom: '16px', opacity: 0.5 }} />
          <p style={{ fontSize: '16px', margin: 0 }}>
            Please select a restaurant to manage currency settings
          </p>
        </div>
      )}
      </>)}
    </div>
  );
};

// Shared / Single Inventory across outlets — point this outlet's stock deduction at another
// outlet you own (e.g. a stall that sells from the main outlet's single stock). Opt-in: only
// shows for owners with more than one outlet; default = this outlet's own stock (no change).
const SharedInventorySettings = ({ restaurantId }) => {
  const [outlets, setOutlets] = useState([]);
  const [sourceId, setSourceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const res = await apiClient.getRestaurants();
        const list = res?.restaurants || [];
        setOutlets(list);
        const self = list.find(r => r.id === restaurantId);
        setSourceId(self?.inventorySourceRestaurantId || '');
      } catch (_) {}
      setLoading(false);
    })();
  }, [restaurantId]);

  const others = outlets.filter(r => r.id !== restaurantId);
  if (loading || others.length === 0) return null; // single-outlet accounts: feature not relevant

  const save = async (val) => {
    setSaving(true); setMsg('');
    try {
      await apiClient.updateRestaurant(restaurantId, { inventorySourceRestaurantId: val || '' });
      setSourceId(val);
      setMsg(val ? '✓ Sales here will now deduct from the selected outlet’s stock.' : '✓ Reverted to this outlet’s own stock.');
    } catch (e) {
      setMsg(e?.message || 'Failed to save');
    }
    setSaving(false);
  };

  return (
    <div style={{ marginTop: '24px', padding: '16px', border: '1px solid #e5e7eb', borderRadius: '10px', background: '#f9fafb' }}>
      <h4 style={{ fontSize: '15px', fontWeight: 700, color: '#111827', margin: 0, marginBottom: '6px' }}>Shared Inventory (multi-outlet)</h4>
      <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '12px' }}>
        For a stall / satellite outlet that sells from another outlet’s stock. Sales here will deduct ingredients from the chosen outlet, so you keep a single stock. The recipes must exist in that outlet.
      </p>
      <label style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '6px' }}>Deduct stock from</label>
      <select
        value={sourceId}
        onChange={(e) => save(e.target.value)}
        disabled={saving}
        style={{ width: '100%', maxWidth: '360px', padding: '10px 12px', border: '1px solid #d1d5db', borderRadius: '8px', fontSize: '14px', background: '#fff' }}
      >
        <option value="">This outlet’s own stock (default)</option>
        {others.map(r => (
          <option key={r.id} value={r.id}>{r.name}</option>
        ))}
      </select>
      {msg && <p style={{ fontSize: '12px', color: msg.startsWith('✓') ? '#059669' : '#dc2626', marginTop: '8px' }}>{msg}</p>}
    </div>
  );
};

// Bar Inventory Settings Component
const BarInventorySettings = ({ restaurantId }) => {
  const [settings, setSettings] = useState({
    enabled: false,
    trackedCategoryIds: [],
    defaultPegSize: 60,
    pourTolerancePercent: 10,
    requireDailyReconciliation: false
  });
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const [settingsRes, stationsRes] = await Promise.all([
          apiClient.getAdminSettings(restaurantId),
          apiClient.getPrintStations(restaurantId)
        ]);
        const s = settingsRes?.settings?.barInventorySettings;
        if (s) setSettings(prev => ({ ...prev, ...s }));
        setCategories(stationsRes?.categories || []);
      } catch (err) {
        console.error('Error loading bar settings:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [restaurantId]);

  const save = async (updated) => {
    setSaving(true);
    try {
      await apiClient.updateAdminSettings(restaurantId, { barInventorySettings: updated });
      setSettings(updated);
      setMessage({ type: 'success', text: 'Bar inventory settings saved!' });
      setTimeout(() => setMessage(null), 2500);
    } catch (err) {
      setMessage({ type: 'error', text: 'Failed to save' });
      setTimeout(() => setMessage(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const toggleCategory = (catId) => {
    const updated = {
      ...settings,
      trackedCategoryIds: settings.trackedCategoryIds.includes(catId)
        ? settings.trackedCategoryIds.filter(id => id !== catId)
        : [...settings.trackedCategoryIds, catId]
    };
    setSettings(updated);
  };

  if (loading) return <p style={{ fontSize: '12px', color: '#9ca3af' }}>Loading...</p>;

  return (
    <div style={{ marginBottom: '20px', maxWidth: '640px' }}>
      <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 6px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Bar Inventory Tracking
      </p>
      <p style={{ fontSize: '12px', color: '#9ca3af', margin: '0 0 12px 0' }}>
        Track individual bottles with weight-based pour accuracy and daily reconciliation.
      </p>

      {message && (
        <div style={{ padding: '8px 12px', borderRadius: '6px', marginBottom: '10px', fontSize: '12px', background: message.type === 'success' ? '#ecfdf5' : '#fef2f2', color: message.type === 'success' ? '#065f46' : '#991b1b' }}>
          {message.text}
        </div>
      )}

      {/* Enable toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: '#111827', borderRadius: '10px', marginBottom: '10px' }}>
        <span style={{ fontSize: '13px', fontWeight: '600', color: '#f9fafb' }}>Enable Bar Bottle Tracking</span>
        <button onClick={() => { const u = { ...settings, enabled: !settings.enabled }; setSettings(u); save(u); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: settings.enabled ? '#10b981' : '#6b7280' }}>
          {settings.enabled ? <FaToggleOn size={22} /> : <FaToggleOff size={22} />}
        </button>
      </div>

      {settings.enabled && (
        <>
          {/* Tracked Categories */}
          <p style={{ fontSize: '11px', fontWeight: '600', color: '#9ca3af', margin: '12px 0 6px 0', textTransform: 'uppercase' }}>Categories to Track</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '12px' }}>
            {categories.map(cat => {
              const isSelected = settings.trackedCategoryIds.includes(cat.id);
              return (
                <button key={cat.id} onClick={() => toggleCategory(cat.id)} style={{
                  padding: '4px 10px', borderRadius: '14px', fontSize: '12px', border: 'none', cursor: 'pointer',
                  background: isSelected ? '#ef4444' : '#374151', color: isSelected ? '#fff' : '#d1d5db'
                }}>
                  {cat.name}
                </button>
              );
            })}
          </div>

          {/* Peg Size & Tolerance */}
          <div style={{ display: 'flex', gap: '10px', marginBottom: '12px' }}>
            <div style={{ flex: 1 }}>
              <label style={{ fontSize: '11px', color: '#9ca3af', display: 'block', marginBottom: '4px' }}>Default Peg Size (ml)</label>
              <input type="number" value={settings.defaultPegSize} onChange={e => setSettings(prev => ({ ...prev, defaultPegSize: Number(e.target.value) }))}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '13px' }} />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ fontSize: '11px', color: '#9ca3af', display: 'block', marginBottom: '4px' }}>Pour Tolerance (%)</label>
              <input type="number" value={settings.pourTolerancePercent} onChange={e => setSettings(prev => ({ ...prev, pourTolerancePercent: Number(e.target.value) }))}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '13px' }} />
            </div>
          </div>

          {/* Require Daily Reconciliation */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: '#1f2937', borderRadius: '8px', marginBottom: '10px' }}>
            <span style={{ fontSize: '12px', color: '#d1d5db' }}>Require Daily Reconciliation</span>
            <button onClick={() => setSettings(prev => ({ ...prev, requireDailyReconciliation: !prev.requireDailyReconciliation }))} style={{ background: 'none', border: 'none', cursor: 'pointer', color: settings.requireDailyReconciliation ? '#10b981' : '#6b7280' }}>
              {settings.requireDailyReconciliation ? <FaToggleOn size={18} /> : <FaToggleOff size={18} />}
            </button>
          </div>

          <button onClick={() => save(settings)} disabled={saving} style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: '600', cursor: 'pointer', opacity: saving ? 0.5 : 1 }}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </>
      )}
    </div>
  );
};

// Discount Approval Settings Component
const ROLE_OPTIONS = ['waiter', 'cashier', 'staff'];
const DiscountApprovalSettings = ({ restaurantId }) => {
  const [settings, setSettings] = useState({
    enabled: false,
    roleConfig: {
      waiter: { requireApproval: false, approvalMethod: 'pin', otpChannel: 'whatsapp', approverRole: 'manager', maxDiscountWithoutApproval: 0 },
      cashier: { requireApproval: false, approvalMethod: 'pin', otpChannel: 'whatsapp', approverRole: 'manager', maxDiscountWithoutApproval: 0 },
      staff: { requireApproval: false, approvalMethod: 'pin', otpChannel: 'whatsapp', approverRole: 'manager', maxDiscountWithoutApproval: 0 }
    }
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    (async () => {
      try {
        const res = await apiClient.getAdminSettings(restaurantId);
        const s = res?.settings?.discountApprovalSettings;
        if (s) setSettings(prev => ({ ...prev, ...s, roleConfig: { ...prev.roleConfig, ...(s.roleConfig || {}) } }));
      } catch (err) {
        console.error('Error loading discount approval settings:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [restaurantId]);

  const save = async (updated) => {
    setSaving(true);
    try {
      await apiClient.updateAdminSettings(restaurantId, { discountApprovalSettings: updated });
      setSettings(updated);
      setMessage({ type: 'success', text: 'Discount approval settings saved!' });
      setTimeout(() => setMessage(null), 2500);
    } catch (err) {
      setMessage({ type: 'error', text: 'Failed to save' });
      setTimeout(() => setMessage(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const updateRole = (role, field, value) => {
    setSettings(prev => ({
      ...prev,
      roleConfig: { ...prev.roleConfig, [role]: { ...prev.roleConfig[role], [field]: value } }
    }));
  };

  if (loading) return <p style={{ fontSize: '12px', color: '#9ca3af' }}>Loading...</p>;

  return (
    <div style={{ marginBottom: '20px', maxWidth: '640px' }}>
      <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 6px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Discount Approval
      </p>
      <p style={{ fontSize: '12px', color: '#9ca3af', margin: '0 0 12px 0' }}>
        Require PIN or OTP verification before staff can apply discounts.
      </p>

      {message && (
        <div style={{ padding: '8px 12px', borderRadius: '6px', marginBottom: '10px', fontSize: '12px', background: message.type === 'success' ? '#ecfdf5' : '#fef2f2', color: message.type === 'success' ? '#065f46' : '#991b1b' }}>
          {message.text}
        </div>
      )}

      {/* Enable toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 14px', background: '#111827', borderRadius: '10px', marginBottom: '10px' }}>
        <span style={{ fontSize: '13px', fontWeight: '600', color: '#f9fafb' }}>Enable Discount Approval</span>
        <button onClick={() => { const u = { ...settings, enabled: !settings.enabled }; setSettings(u); save(u); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: settings.enabled ? '#10b981' : '#6b7280' }}>
          {settings.enabled ? <FaToggleOn size={22} /> : <FaToggleOff size={22} />}
        </button>
      </div>

      {settings.enabled && (
        <>
          {ROLE_OPTIONS.map(role => {
            const config = settings.roleConfig[role] || {};
            return (
              <div key={role} style={{ background: '#1f2937', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', border: '1px solid #374151' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                  <span style={{ fontSize: '13px', fontWeight: '600', color: '#f9fafb', textTransform: 'capitalize' }}>{role}</span>
                  <button onClick={() => updateRole(role, 'requireApproval', !config.requireApproval)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: config.requireApproval ? '#10b981' : '#6b7280' }}>
                    {config.requireApproval ? <FaToggleOn size={18} /> : <FaToggleOff size={18} />}
                  </button>
                </div>
                {config.requireApproval && (
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <div>
                      <label style={{ fontSize: '10px', color: '#9ca3af', display: 'block', marginBottom: '3px' }}>Method</label>
                      <select value={config.approvalMethod || 'pin'} onChange={e => updateRole(role, 'approvalMethod', e.target.value)}
                        style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '12px' }}>
                        <option value="pin">Manager PIN</option>
                        <option value="otp">OTP (WhatsApp/Email)</option>
                      </select>
                    </div>
                    {config.approvalMethod === 'otp' && (
                      <div>
                        <label style={{ fontSize: '10px', color: '#9ca3af', display: 'block', marginBottom: '3px' }}>OTP Channel</label>
                        <select value={config.otpChannel || 'whatsapp'} onChange={e => updateRole(role, 'otpChannel', e.target.value)}
                          style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '12px' }}>
                          <option value="whatsapp">WhatsApp</option>
                          <option value="email">Email</option>
                          <option value="both">Both</option>
                        </select>
                      </div>
                    )}
                    <div>
                      <label style={{ fontSize: '10px', color: '#9ca3af', display: 'block', marginBottom: '3px' }}>Approver</label>
                      <select value={config.approverRole || 'manager'} onChange={e => updateRole(role, 'approverRole', e.target.value)}
                        style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '12px' }}>
                        <option value="manager">Manager</option>
                        <option value="owner">Owner</option>
                      </select>
                    </div>
                    <div>
                      <label style={{ fontSize: '10px', color: '#9ca3af', display: 'block', marginBottom: '3px' }}>Auto-approve below</label>
                      <input type="number" value={config.maxDiscountWithoutApproval || 0} onChange={e => updateRole(role, 'maxDiscountWithoutApproval', Number(e.target.value))}
                        placeholder="0 = always" style={{ width: '80px', padding: '6px 8px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '12px' }} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          <button onClick={() => save(settings)} disabled={saving} style={{ marginTop: '8px', padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: '600', cursor: 'pointer', opacity: saving ? 0.5 : 1 }}>
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </>
      )}
    </div>
  );
};

// Print Station Manager Component — Kitchen Routing
const STATION_TYPES = [
  { id: 'kitchen', label: 'Kitchen' },
  { id: 'bar', label: 'Bar' },
  { id: 'expo', label: 'Expo' },
  { id: 'pastry', label: 'Pastry' },
  { id: 'other', label: 'Other' },
];

const PrintStationManager = ({ restaurantId }) => {
  const [stations, setStations] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingStation, setEditingStation] = useState(null); // null | 'new' | station object
  const [formData, setFormData] = useState({ name: '', type: 'kitchen', categoryIds: [], isDefault: false, enabled: true });
  const [notification, setNotification] = useState(null);
  const [kotPrintingMode, setKotPrintingMode] = useState('single');

  const loadStations = async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const res = await apiClient.getPrintStations(restaurantId);
      if (res.success) {
        setStations(res.printStations || []);
        setCategories(res.categories || []);
        setKotPrintingMode(res.kotPrintingMode || 'single');
      }
    } catch (err) {
      console.error('Error loading print stations:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadStations(); }, [restaurantId]);

  const saveStations = async (updatedStations, mode) => {
    setSaving(true);
    try {
      const res = await apiClient.updatePrintStations(restaurantId, updatedStations, mode || kotPrintingMode);
      if (res.success) {
        setStations(res.printStations || updatedStations);
        if (res.kotPrintingMode) setKotPrintingMode(res.kotPrintingMode);
        setNotification({ type: 'success', message: 'Print stations saved!' });
        setTimeout(() => setNotification(null), 2500);
      }
    } catch (err) {
      console.error('Error saving print stations:', err);
      setNotification({ type: 'error', message: 'Failed to save. Try again.' });
      setTimeout(() => setNotification(null), 3000);
    } finally {
      setSaving(false);
    }
  };

  const startAdd = () => {
    setFormData({ name: '', type: 'kitchen', categoryIds: [], isDefault: stations.length === 0, enabled: true });
    setEditingStation('new');
  };

  const startEdit = (station) => {
    setFormData({ name: station.name, type: station.type, categoryIds: [...(station.categoryIds || [])], isDefault: station.isDefault || false, enabled: station.enabled !== false });
    setEditingStation(station);
  };

  const cancelEdit = () => { setEditingStation(null); };

  const handleSave = () => {
    if (!formData.name.trim()) return;
    let updated;
    if (editingStation === 'new') {
      const newStation = {
        id: `ps_${Date.now().toString(36)}`,
        ...formData,
        name: formData.name.trim(),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      updated = [...stations, newStation];
    } else {
      updated = stations.map(s => s.id === editingStation.id ? { ...s, ...formData, name: formData.name.trim(), updatedAt: new Date().toISOString() } : s);
    }
    // Enforce single default
    if (formData.isDefault) {
      updated = updated.map(s => ({ ...s, isDefault: s.id === (editingStation === 'new' ? updated[updated.length - 1].id : editingStation.id) }));
    }
    setEditingStation(null);
    saveStations(updated);
  };

  const deleteStation = (stationId) => {
    const updated = stations.filter(s => s.id !== stationId);
    saveStations(updated);
  };

  const toggleEnabled = (stationId) => {
    const updated = stations.map(s => s.id === stationId ? { ...s, enabled: !s.enabled, updatedAt: new Date().toISOString() } : s);
    saveStations(updated);
  };

  const toggleCategory = (catId) => {
    setFormData(prev => ({
      ...prev,
      categoryIds: prev.categoryIds.includes(catId)
        ? prev.categoryIds.filter(id => id !== catId)
        : [...prev.categoryIds, catId]
    }));
  };

  // Find categories not assigned to any station
  const assignedCatIds = new Set(stations.flatMap(s => s.categoryIds || []));
  const unassignedCats = categories.filter(c => !assignedCatIds.has(c.id));

  if (!restaurantId) return null;

  return (
    <div style={{ marginBottom: '20px', maxWidth: '640px' }}>
      <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
        Print Stations &mdash; Kitchen Routing
      </p>
      <p style={{ fontSize: '12px', color: '#9ca3af', margin: '-8px 0 12px 0' }}>
        Route KOT items to different printers by category. Each station can be assigned to a KOT printer app instance.
      </p>

      <div style={{ padding: '10px 12px', borderRadius: '8px', marginBottom: '12px',
        background: '#111827', border: '1px solid #374151', fontSize: '12px', color: '#9ca3af' }}>
        Define kitchen zones and assign menu categories below. Printer hardware is configured per-device in the Printer Setup panel above.
      </div>

      {notification && (
        <div style={{ padding: '8px 12px', borderRadius: '6px', marginBottom: '10px', fontSize: '12px', background: notification.type === 'success' ? '#ecfdf5' : '#fef2f2', color: notification.type === 'success' ? '#065f46' : '#991b1b' }}>
          {notification.message}
        </div>
      )}

      {loading ? (
        <p style={{ fontSize: '12px', color: '#9ca3af' }}>Loading stations...</p>
      ) : (
        <>
          {/* Station list */}
          {stations.map(station => (
            <div key={station.id} style={{ background: '#111827', borderRadius: '10px', padding: '12px 14px', marginBottom: '8px', opacity: station.enabled ? 1 : 0.5 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <span style={{ fontSize: '14px', fontWeight: '600', color: '#f9fafb' }}>{station.name}</span>
                  <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', background: '#1f2937', color: '#9ca3af', textTransform: 'uppercase' }}>
                    {station.type || 'kitchen'}
                  </span>
                  {station.isDefault && (
                    <span style={{ fontSize: '10px', fontWeight: '600', padding: '2px 6px', borderRadius: '4px', background: '#065f46', color: '#6ee7b7' }}>DEFAULT</span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button onClick={() => startEdit(station)} style={{ background: 'none', border: 'none', color: '#6b7280', cursor: 'pointer', padding: '4px' }} title="Edit"><FaEdit size={13} /></button>
                  <button onClick={() => toggleEnabled(station.id)} style={{ background: 'none', border: 'none', color: station.enabled ? '#10b981' : '#6b7280', cursor: 'pointer', padding: '4px' }} title={station.enabled ? 'Disable' : 'Enable'}>
                    {station.enabled ? <FaToggleOn size={16} /> : <FaToggleOff size={16} />}
                  </button>
                  <button onClick={() => deleteStation(station.id)} style={{ background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', padding: '4px' }} title="Delete"><FaTrash size={12} /></button>
                </div>
              </div>
              <p style={{ fontSize: '11px', color: '#6b7280', margin: '4px 0 0 0' }}>
                {(station.categoryIds || []).length} categories assigned
              </p>
            </div>
          ))}

          {/* Add / Edit form */}
          {editingStation ? (
            <div style={{ background: '#1f2937', borderRadius: '10px', padding: '14px', marginBottom: '8px', border: '1px solid #374151' }}>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '10px' }}>
                <input
                  type="text"
                  placeholder="Station name (e.g. Main Kitchen)"
                  value={formData.name}
                  onChange={e => setFormData(prev => ({ ...prev, name: e.target.value }))}
                  style={{ flex: 1, padding: '8px 10px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '13px', outline: 'none' }}
                  maxLength={50}
                  autoFocus
                />
                <select
                  value={formData.type}
                  onChange={e => setFormData(prev => ({ ...prev, type: e.target.value }))}
                  style={{ padding: '8px 10px', borderRadius: '6px', border: '1px solid #374151', background: '#111827', color: '#f9fafb', fontSize: '13px', outline: 'none' }}
                >
                  {STATION_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
              </div>

              {/* Category checkboxes */}
              <p style={{ fontSize: '11px', fontWeight: '600', color: '#9ca3af', margin: '0 0 6px 0', textTransform: 'uppercase' }}>Assign Categories</p>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px', maxHeight: '140px', overflowY: 'auto' }}>
                {categories.map(cat => {
                  const isSelected = formData.categoryIds.includes(cat.id);
                  const assignedElsewhere = !isSelected && stations.some(s => s.id !== (editingStation === 'new' ? null : editingStation.id) && (s.categoryIds || []).includes(cat.id));
                  return (
                    <button
                      key={cat.id}
                      onClick={() => toggleCategory(cat.id)}
                      style={{
                        padding: '4px 10px', borderRadius: '14px', fontSize: '12px', border: 'none', cursor: 'pointer',
                        background: isSelected ? '#ef4444' : assignedElsewhere ? '#1f2937' : '#374151',
                        color: isSelected ? '#fff' : assignedElsewhere ? '#6b7280' : '#d1d5db',
                        opacity: assignedElsewhere ? 0.6 : 1,
                      }}
                    >
                      {cat.name}{assignedElsewhere ? ' ✓' : ''}
                    </button>
                  );
                })}
                {categories.length === 0 && <p style={{ fontSize: '11px', color: '#6b7280' }}>No categories found. Add menu categories first.</p>}
              </div>

              {/* Default + actions */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#9ca3af', cursor: 'pointer' }}>
                  <input type="checkbox" checked={formData.isDefault} onChange={e => setFormData(prev => ({ ...prev, isDefault: e.target.checked }))} />
                  Default station (unassigned categories route here)
                </label>
                <div style={{ display: 'flex', gap: '6px' }}>
                  <button onClick={cancelEdit} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #374151', background: 'none', color: '#9ca3af', fontSize: '12px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={handleSave} disabled={!formData.name.trim() || saving} style={{ padding: '6px 12px', borderRadius: '6px', border: 'none', background: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: '600', cursor: 'pointer', opacity: (!formData.name.trim() || saving) ? 0.5 : 1 }}>
                    {saving ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <button onClick={startAdd} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 14px', borderRadius: '8px', border: '1px dashed #374151', background: 'none', color: '#6b7280', fontSize: '12px', cursor: 'pointer', width: '100%', justifyContent: 'center' }}>
              <FaPlus size={10} /> Add Print Station
            </button>
          )}

          {/* Unassigned categories warning */}
          {unassignedCats.length > 0 && stations.length > 0 && (
            <div style={{ marginTop: '8px', padding: '8px 12px', borderRadius: '6px', background: '#1c1917', border: '1px solid #374151', fontSize: '11px', color: '#a8a29e' }}>
              <strong>Unassigned categories:</strong> {unassignedCats.map(c => c.name).join(', ')} — these will route to the default station.
            </div>
          )}
        </>
      )}
    </div>
  );
};

// Setting Toggle Component
const SettingToggle = ({ setting, printSettings, toggleSetting, disabled = false }) => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '14px',
      backgroundColor: disabled ? '#f9fafb' : '#faf5f7',
      borderRadius: '12px',
      border: '1px solid #f1f5f9',
      opacity: disabled ? 0.6 : 1
    }}
  >
    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', flex: 1 }}>
      <div style={{
        width: '34px',
        height: '34px',
        borderRadius: '10px',
        background: printSettings[setting.key] && !disabled ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#e5e7eb',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: printSettings[setting.key] && !disabled ? 'white' : '#6b7280',
        flexShrink: 0
      }}>
        {setting.icon}
      </div>
      <div style={{ flex: 1 }}>
        <p style={{
          fontWeight: '600',
          color: disabled ? '#9ca3af' : '#1f2937',
          margin: '0 0 2px 0',
          fontSize: '13px'
        }}>
          {setting.title}
        </p>
        <p style={{
          color: disabled ? '#9ca3af' : '#6b7280',
          margin: 0,
          fontSize: '12px',
          lineHeight: '1.4'
        }}>
          {setting.description}
        </p>
      </div>
    </div>
    <button
      onClick={() => !disabled && toggleSetting(setting.key)}
      disabled={disabled}
      style={{
        width: '44px',
        height: '26px',
        borderRadius: '13px',
        border: 'none',
        cursor: disabled ? 'not-allowed' : 'pointer',
        position: 'relative',
        transition: 'all 0.2s',
        backgroundColor: printSettings[setting.key] && !disabled ? '#ef4444' : '#d1d5db',
        flexShrink: 0,
        marginLeft: '12px'
      }}
    >
      <div style={{
        width: '20px',
        height: '20px',
        borderRadius: '50%',
        backgroundColor: 'white',
        position: 'absolute',
        top: '3px',
        left: printSettings[setting.key] ? '21px' : '3px',
        transition: 'all 0.2s',
        boxShadow: '0 2px 4px rgba(0,0,0,0.15)'
      }} />
    </button>
  </div>
);

// Detect platform for KOT Printer download (client-side)
const getDownloadPlatform = () => {
  if (typeof navigator === 'undefined') return { isWindows: false, isMac: false };
  const ua = navigator.userAgent || '';
  const platform = navigator.platform || '';
  const isWindows = /Win/i.test(ua) || /Win/i.test(platform);
  const isMac = /Mac/i.test(ua) || /Mac/i.test(platform);
  return { isWindows, isMac };
};

// Print Settings Component
const PrintSettings = ({ restaurants, selectedRestaurant, setSelectedRestaurant }) => {
  const [generatingArabicNames, setGeneratingArabicNames] = useState(false);
  // The restaurant's own tax settings, so the sample bill preview shows tax the way real bills do
  // (none / added on top / included in prices) instead of a fixed "5% added on top".
  const [previewTax, setPreviewTax] = useState(null);
  useEffect(() => {
    const rid = selectedRestaurant?.id;
    if (!rid) return undefined;
    let alive = true;
    apiClient.getTaxSettings(rid).then((r) => { if (alive && r?.success) setPreviewTax(r.taxSettings || null); }).catch(() => {});
    return () => { alive = false; };
  }, [selectedRestaurant?.id]);
  const [arabicNamesStatus, setArabicNamesStatus] = useState(null);
  const [printSettings, setPrintSettings] = useState({
    // Dashboard UI settings
    kotPrinterEnabled: true,
    manualPrintEnabled: true,
    showSuccessNotifications: true,
    showKOTSummaryAfterOrder: true,
    showBillSummaryAfterBilling: true,
    // Auto-print triggers
    autoPrintOnKOT: true,
    autoPrintOnBilling: false,
    // Advanced
    usePusherForKOT: false,
    // Online/QR orders: auto-accept to kitchen + auto-print KOT (default ON)
    autoPrintOnOnlineOrder: true,
    autoPrintOnTableCall: false,
    // Bill print font size & font
    billFontSize: 'medium',
    billFontScale: 100,
    billFontFamily: 'default',
    // Paper size (58mm or 80mm thermal printer)
    printerWidth: 80,
    tokenBillingEnabled: false,
    enableUpdateWithoutKOT: false,
    enableKOTAndPrint: false,
    enableSaveAndPrint: false,
    kotThenBill: false,
    imagePrintEnabled: false,
    // Auto-print on button click (Tauri desktop)
    autoPrintOnPlaceOrder: false,
    autoPrintOnKOTAndPrint: true,
    autoPrintOnCompleteBilling: false,
    autoPrintOnBillAndPrint: true,
    showOrderStatusQR: false,
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotification, setSaveNotification] = useState(null); // { type: 'success'|'error', message }
  const [logoUploading, setLogoUploading] = useState(false);
  const logoFileRef = useRef(null);
  const [installerUrls, setInstallerUrls] = useState({ windowsUrl: null, macUrl: null });
  const [installerUrlsLoading, setInstallerUrlsLoading] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [platform, setPlatform] = useState({ isWindows: false, isMac: false });
  // KOT Exclusion: categories and menu items for selection UI
  const [kotExclusionCategories, setKotExclusionCategories] = useState([]);
  const [kotExclusionMenuItems, setKotExclusionMenuItems] = useState([]);
  const [kotExclusionItemSearch, setKotExclusionItemSearch] = useState('');
  const [kotExclusionDropdownOpen, setKotExclusionDropdownOpen] = useState(false);
  const kotExclusionDropdownRef = useRef(null);

  const loadPrintSettings = async (restaurantId) => {
    if (!restaurantId) return;

    setLoading(true);
    try {
      const response = await apiClient.getPrintSettings(restaurantId);
      if (response.success) {
        setPrintSettings(response.printSettings);
      }
    } catch (error) {
      console.error('Error loading print settings:', error);
    } finally {
      setLoading(false);
    }
  };

  const savePrintSettings = async () => {
    if (!selectedRestaurant?.id) return;

    setSaving(true);
    setSaveNotification(null);
    try {
      const { _previewTab, _uiBillExpanded, _uiKotExpanded, ...settingsToSave } = printSettings;
      const response = await apiClient.updatePrintSettings(selectedRestaurant.id, settingsToSave);
      if (response.success) {
        setSaveNotification({ type: 'success', message: 'Print settings saved successfully!' });
        setTimeout(() => setSaveNotification(null), 3000);
      }
    } catch (error) {
      console.error('Error saving print settings:', error);
      setSaveNotification({ type: 'error', message: 'Failed to save print settings. Please try again.' });
      setTimeout(() => setSaveNotification(null), 4000);
    } finally {
      setSaving(false);
    }
  };

  const toggleSetting = (key) => {
    setPrintSettings(prev => ({
      ...prev,
      [key]: !prev[key]
    }));
  };

  // Load print settings when restaurant changes
  useEffect(() => {
    if (selectedRestaurant?.id) {
      loadPrintSettings(selectedRestaurant.id);
      // Load categories and menu items for KOT exclusion UI
      apiClient.getCategories(selectedRestaurant.id).then(res => {
        const cats = res?.categories || [];
        setKotExclusionCategories(cats);
      }).catch(() => {});
      apiClient.getMenu(selectedRestaurant.id).then(res => {
        const items = res.menuItems || res.items || [];
        setKotExclusionMenuItems(items);
      }).catch(() => {});
    }
  }, [selectedRestaurant?.id]);

  // Close KOT exclusion dropdown on click outside
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (kotExclusionDropdownRef.current && !kotExclusionDropdownRef.current.contains(e.target)) {
        setKotExclusionDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Load KOT Printer installer URLs and detect platform / owner
  useEffect(() => {
    setPlatform(getDownloadPlatform());
    try {
      const userData = localStorage.getItem('user');
      if (userData) {
        const user = JSON.parse(userData);
        setIsOwner(user.role === 'owner');
      }
    } catch (_) {}
    let cancelled = false;
    (async () => {
      setInstallerUrlsLoading(true);
      try {
        const res = await apiClient.getPrintInstallerUrls();
        if (!cancelled && res.success) {
          setInstallerUrls({ windowsUrl: res.windowsUrl || null, macUrl: res.macUrl || null });
        }
      } catch (_) {
        if (!cancelled) setInstallerUrls({ windowsUrl: null, macUrl: null });
      } finally {
        if (!cancelled) setInstallerUrlsLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const settingsConfig = [
    // Button settings (shared — visible on both Web and Tauri)
    {
      key: 'enableKOTAndPrint',
      title: 'KOT & Print Button',
      description: 'Show combined button to send KOT and always print KOT slip',
      icon: <FaPrint size={18} />,
      section: 'buttons'
    },
    {
      key: 'enableSaveAndPrint',
      title: 'Bill & Print Button',
      description: 'Show combined button to complete billing and always print bill',
      icon: <FaReceipt size={18} />,
      section: 'buttons'
    },
    {
      key: 'kotThenBill',
      title: 'KOT + Bill Button (one-click)',
      description: 'Show one button that places the order, prints the KOT, then prints the bill — order stays unpaid so you settle payment after',
      icon: <FaReceipt size={18} />,
      section: 'buttons'
    },
    {
      key: 'enableUpdateWithoutKOT',
      title: 'Update Order Without KOT',
      description: 'Allow saving order changes without sending to kitchen (for drinks, water etc.)',
      icon: <FaEdit size={18} />,
      section: 'buttons'
    },
    {
      key: 'imagePrintEnabled',
      title: 'Image Receipts on Mobile App (beta)',
      description: 'On the mobile POS app, print the bill/KOT as a designed image (same look as desktop) instead of plain text. Only for thermal printers that support image printing — falls back to text automatically. Leave OFF unless your printers support it.',
      icon: <FaPrint size={18} />,
      section: 'buttons'
    },
    {
      key: 'tokenBillingEnabled',
      title: 'Food Court Token Billing',
      description: 'Print separate category-wise token slips after billing for counter pickup',
      icon: <FaTicketAlt size={18} />,
      section: 'buttons'
    },
    // Desktop App (Tauri) — auto-print settings for all 4 buttons
    {
      key: 'autoPrintOnPlaceOrder',
      title: 'Print KOT on "Place Order"',
      description: 'Silently print KOT slip when Place Order is clicked',
      icon: <FaPrint size={18} />,
      section: 'tauri'
    },
    {
      key: 'autoPrintOnKOTAndPrint',
      title: 'Print KOT on "KOT & Print"',
      description: 'Silently print KOT slip when KOT & Print is clicked',
      icon: <FaPrint size={18} />,
      section: 'tauri'
    },
    {
      key: 'autoPrintOnCompleteBilling',
      title: 'Print Bill on "Complete Billing"',
      description: 'Silently print bill when Complete Billing is clicked',
      icon: <FaReceipt size={18} />,
      section: 'tauri'
    },
    {
      key: 'autoPrintOnBillAndPrint',
      title: 'Print Bill on "Bill & Print"',
      description: 'Silently print bill when Bill & Print is clicked',
      icon: <FaReceipt size={18} />,
      section: 'tauri'
    },
    // Web — auto-print via KOT Printer App (Pusher)
    {
      key: 'kotPrinterEnabled',
      title: 'KOT Printer App',
      description: 'Enable automatic printing via dine-kot-printer desktop app',
      icon: <FaPrint size={18} />,
      section: 'web'
    },
    {
      key: 'autoPrintOnKOT',
      title: 'Auto-Print on KOT',
      description: 'Automatically print when order is sent to kitchen',
      icon: <FaPrint size={18} />,
      section: 'web'
    },
    {
      key: 'autoPrintOnBilling',
      title: 'Auto-Print on Billing',
      description: 'Automatically print bill when billing is completed',
      icon: <FaReceipt size={18} />,
      section: 'web'
    },
    {
      key: 'usePusherForKOT',
      title: 'Enable Real-time Print Events',
      description: 'Send print events via Firebase so desktop terminal and KOT printer app can auto-print remotely',
      icon: <FaClock size={18} />,
      section: 'remote'
    },
    {
      key: 'showPrintNotifications',
      title: 'Show Print Notifications',
      description: 'Show a small indicator on desktop terminal when a remote print command arrives (useful for debugging)',
      icon: <FaBell size={18} />,
      section: 'remote'
    },
    // Display settings (shared)
    {
      key: 'showOrderStatusQR',
      title: 'Track-Your-Order QR on Bill',
      description: 'Print a QR on the customer bill that opens a live order-status page on their phone. Works on thermal/native prints.',
      icon: <FaReceipt size={18} />,
      section: 'display'
    },
    {
      key: 'showSuccessNotifications',
      title: 'Show Success Notifications',
      description: 'Show success messages (order placed, billing complete) on the billing screen. Errors always show.',
      icon: <FaBell size={18} />,
      section: 'display'
    },
    {
      key: 'showKOTSummaryAfterOrder',
      title: 'Show KOT Summary After Order',
      description: 'Display order summary on dashboard after placing order to kitchen',
      icon: <FaEye size={18} />,
      section: 'display'
    },
    {
      key: 'showBillSummaryAfterBilling',
      title: 'Show Bill Summary After Billing',
      description: 'Display bill summary on dashboard after completing billing',
      icon: <FaEye size={18} />,
      section: 'display'
    },
    {
      key: 'manualPrintEnabled',
      title: 'Manual Print Button',
      description: 'Show manual print button on dashboard order summary',
      icon: <FaReceipt size={18} />,
      section: 'display'
    },
    {
      key: 'autoPrintOnOnlineOrder',
      title: 'Auto-Accept & Print Online Orders',
      description: 'Send QR/online orders straight to the kitchen and auto-print the KOT on arrival (no manual accept). Turn off to review orders first.',
      icon: <FaStore size={18} />,
      section: 'web'
    },
    {
      key: 'autoPrintOnTableCall',
      title: 'Auto-Print Table Calls',
      description: 'Auto-print when customer requests service (Coming soon)',
      icon: <FaUsers size={18} />,
      section: 'future',
      disabled: true
    }
  ];

  return (
    <div>
      <div style={{ marginBottom: '24px' }}>
        <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#1f2937', margin: '0 0 8px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <FaPrint size={20} />
          Print Settings
        </h2>
        <p style={{ color: '#6b7280', margin: 0, fontSize: '14px' }}>
          Configure printing behavior and order summary display settings
        </p>
      </div>

      {/* Restaurant Selection */}
      <div style={{ marginBottom: '24px' }}>
        <p style={{ fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '12px' }}>
          Select Restaurant
        </p>
        <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {restaurants.map((restaurant) => (
            <button
              key={restaurant.id}
              onClick={() => {
                setSelectedRestaurant(restaurant);
              }}
              style={{
                padding: '10px 18px',
                borderRadius: '8px',
                fontWeight: 500,
                fontSize: '13px',
                border: selectedRestaurant?.id === restaurant.id ? '1px solid #111827' : '1px solid #e5e7eb',
                background: selectedRestaurant?.id === restaurant.id ? '#111827' : 'white',
                color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                cursor: 'pointer',
                transition: 'all 0.15s',
                boxShadow: 'none',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <FaStore size={14} />
              {restaurant.name}
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '40px 0' }}>
          <FaSpinner className="spin" size={24} style={{ color: '#ef4444' }} />
          <p style={{ color: '#6b7280', marginTop: '12px' }}>Loading print settings...</p>
        </div>
      ) : selectedRestaurant ? (
        <>
          {/* Saving overlay */}
          {saving && (
            <div style={{
              position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
              backgroundColor: 'rgba(255,255,255,0.6)', zIndex: 9998,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              backdropFilter: 'blur(2px)'
            }}>
              <div style={{
                display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px',
                background: 'white', padding: '32px 48px', borderRadius: '16px',
                boxShadow: '0 8px 32px rgba(0,0,0,0.12)'
              }}>
                <FaSpinner className="spin" size={28} style={{ color: '#ef4444' }} />
                <p style={{ fontSize: '15px', fontWeight: '600', color: '#374151', margin: 0 }}>Saving print settings...</p>
              </div>
            </div>
          )}

          {/* Toast notification */}
          {saveNotification && (
            <div style={{
              padding: '12px 18px', borderRadius: '10px', marginBottom: '16px',
              display: 'flex', alignItems: 'center', gap: '8px',
              fontSize: '13px', fontWeight: '600',
              backgroundColor: saveNotification.type === 'success' ? '#f0fdf4' : '#fef2f2',
              color: saveNotification.type === 'success' ? '#166534' : '#991b1b',
              border: `1px solid ${saveNotification.type === 'success' ? '#bbf7d0' : '#fecaca'}`
            }}>
              {saveNotification.type === 'success' ? <FaCheck size={14} /> : <FaTimes size={14} />}
              {saveNotification.message}
            </div>
          )}

          {/* Save Button (top) */}
          <div style={{ marginBottom: '20px', display: 'flex', justifyContent: 'flex-end' }}>
            <button
              onClick={savePrintSettings}
              disabled={saving}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                padding: '12px 24px',
                background: saving ? '#d1d5db' : '#111827',
                color: 'white', border: 'none', borderRadius: '10px',
                fontSize: '14px', fontWeight: 600,
                cursor: saving ? 'not-allowed' : 'pointer',
                boxShadow: saving ? 'none' : '0 4px 14px rgba(236,72,153,0.35)',
                transition: 'all 0.2s', maxWidth: '300px'
              }}
            >
              {saving ? <><FaSpinner className="spin" size={16} /> Saving...</> : <><FaSave size={16} /> Save Print Settings</>}
            </button>
          </div>

          {/* Two-column layout: All settings left, Font preview right */}
          <div style={{ display: 'flex', gap: '24px', alignItems: 'flex-start' }}>
            {/* LEFT COLUMN — All Settings */}
            <div style={{ flex: '1', minWidth: '340px', maxWidth: '640px' }}>

              {/* How the 4 Buttons Work — info card */}
              <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#f0f9ff', borderRadius: '10px', border: '1px solid #bae6fd' }}>
                <p style={{ fontSize: '13px', fontWeight: '600', color: '#0369a1', margin: '0 0 8px 0' }}>How the 4 Buttons Work</p>
                <div style={{ fontSize: '12px', color: '#475569', lineHeight: 1.7 }}>
                  <div style={{ display: 'flex', gap: '8px' }}><span style={{ fontWeight: 600, minWidth: '110px' }}>Place Order</span><span>Sends KOT. Auto-prints if enabled below.</span></div>
                  <div style={{ display: 'flex', gap: '8px' }}><span style={{ fontWeight: 600, minWidth: '110px' }}>KOT & Print</span><span>Sends KOT + always prints KOT slip.</span></div>
                  <div style={{ display: 'flex', gap: '8px' }}><span style={{ fontWeight: 600, minWidth: '110px' }}>Complete Bill</span><span>Bills order. Auto-prints if enabled below.</span></div>
                  <div style={{ display: 'flex', gap: '8px' }}><span style={{ fontWeight: 600, minWidth: '110px' }}>Bill & Print</span><span>Bills + always prints bill.</span></div>
                  <div style={{ marginTop: '6px', fontSize: '11px', color: '#64748b' }}>
                    Desktop App: Silent print to default printer &nbsp;|&nbsp; Web: Opens system print dialog
                  </div>
                </div>
              </div>

              {/* Button Settings (shared) */}
              <div style={{ marginBottom: '20px' }}>
                <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Button Settings
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {settingsConfig.filter(s => s.section === 'buttons').map((setting) => (
                    <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} />
                  ))}
                </div>
              </div>

              {/* Native App — Auto-Print (visible in Tauri, Electron, Capacitor) */}
              {!isWeb() && (
                <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <FaDesktop size={14} style={{ color: '#16a34a' }} />
                    <p style={{ fontSize: '13px', fontWeight: '600', color: '#15803d', margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Native App — Silent Auto-Print
                    </p>
                  </div>
                  <p style={{ fontSize: '11px', color: '#166534', margin: '0 0 10px 0' }}>
                    Prints silently to your configured printer. No dialog box. Supports built-in, Bluetooth, WiFi, and USB printers.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {settingsConfig.filter(s => s.section === 'tauri').map((setting) => (
                      <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} />
                    ))}
                  </div>
                  <div style={{ marginTop: '12px' }}>
                    <NativePrinterSettings restaurantId={selectedRestaurant?.id} />
                  </div>
                </div>
              )}

              {/* Web — Auto-Print via KOT Printer App (only visible in browser) */}
              {isWeb() && (
                <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#eff6ff', borderRadius: '10px', border: '1px solid #bfdbfe' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                    <FaGlobe size={14} style={{ color: '#2563eb' }} />
                    <p style={{ fontSize: '13px', fontWeight: '600', color: '#1d4ed8', margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Web — Auto-Print via KOT Printer App
                    </p>
                  </div>
                  <p style={{ fontSize: '11px', color: '#1e40af', margin: '0 0 10px 0' }}>
                    Requires dine-kot-printer desktop app running on the same network.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {settingsConfig.filter(s => s.section === 'web').map((setting) => (
                      <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} />
                    ))}
                  </div>
                </div>
              )}

              {/* Remote Print — visible on both web and Electron */}
              <div style={{ marginBottom: '20px', padding: '14px 16px', background: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <FaClock size={14} style={{ color: '#16a34a' }} />
                  <p style={{ fontSize: '13px', fontWeight: '600', color: '#15803d', margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Remote Print
                  </p>
                </div>
                <p style={{ fontSize: '11px', color: '#166534', margin: '0 0 10px 0' }}>
                  Allow desktop terminal or KOT printer app to receive and print orders automatically.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {settingsConfig.filter(s => s.section === 'remote').map((setting) => (
                    <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} />
                  ))}
                </div>
              </div>

              {/* Display Settings */}
              <div style={{ marginBottom: '20px' }}>
                <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Display Settings
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {settingsConfig.filter(s => s.section === 'display').map((setting) => (
                    <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} />
                  ))}
                </div>
              </div>

                {/* ── KOT Exclusion Settings ── */}
                <div style={{ marginBottom: '20px' }}>
                  <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    KOT Item Exclusion
                  </p>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: printSettings.kotExclusionEnabled ? '#fef3c7' : '#f9fafb', borderRadius: '8px', border: '1px solid', borderColor: printSettings.kotExclusionEnabled ? '#fbbf24' : '#e5e7eb', marginBottom: '12px' }}>
                    <div>
                      <p style={{ margin: 0, fontSize: '13px', fontWeight: 600, color: '#374151' }}>Exclude items from KOT</p>
                      <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#6b7280' }}>Skip selected categories/items from KOT printing (still shown on bills & orders)</p>
                    </div>
                    <button
                      onClick={() => toggleSetting('kotExclusionEnabled')}
                      style={{
                        width: '44px', height: '24px', borderRadius: '12px', border: 'none', cursor: 'pointer',
                        background: printSettings.kotExclusionEnabled ? '#f59e0b' : '#d1d5db',
                        position: 'relative', transition: 'background 0.2s', flexShrink: 0,
                      }}
                    >
                      <span style={{
                        position: 'absolute', top: '2px', left: printSettings.kotExclusionEnabled ? '22px' : '2px',
                        width: '20px', height: '20px', borderRadius: '50%', background: 'white',
                        transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
                      }} />
                    </button>
                  </div>

                  {printSettings.kotExclusionEnabled && (
                    <div style={{ padding: '14px', background: '#fffbeb', borderRadius: '8px', border: '1px solid #fde68a' }}>
                      {/* Category Exclusion */}
                      <p style={{ fontSize: '12px', fontWeight: 600, color: '#92400e', margin: '0 0 8px 0' }}>Exclude Entire Categories</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '16px' }}>
                        {kotExclusionCategories.map(cat => {
                          const isExcluded = (printSettings.kotExcludedCategories || []).includes(cat.id);
                          return (
                            <button
                              key={cat.id}
                              onClick={() => {
                                setPrintSettings(prev => {
                                  const current = prev.kotExcludedCategories || [];
                                  const next = current.includes(cat.id) ? current.filter(id => id !== cat.id) : [...current, cat.id];
                                  return { ...prev, kotExcludedCategories: next };
                                });
                              }}
                              style={{
                                padding: '5px 12px', fontSize: '12px', fontWeight: 600, borderRadius: '16px', cursor: 'pointer',
                                border: isExcluded ? '2px solid #dc2626' : '1px solid #d1d5db',
                                background: isExcluded ? '#fef2f2' : 'white',
                                color: isExcluded ? '#dc2626' : '#374151',
                              }}
                            >
                              {isExcluded ? '✕ ' : ''}{cat.name}
                            </button>
                          );
                        })}
                        {kotExclusionCategories.length === 0 && (
                          <p style={{ fontSize: '11px', color: '#9ca3af', margin: 0 }}>No categories found</p>
                        )}
                      </div>

                      {/* Item Exclusion */}
                      <p style={{ fontSize: '12px', fontWeight: 600, color: '#92400e', margin: '0 0 8px 0' }}>Exclude Specific Items</p>
                      <div ref={kotExclusionDropdownRef} style={{ position: 'relative' }}>
                        <input
                          type="text"
                          placeholder="Search menu items..."
                          value={kotExclusionItemSearch}
                          onChange={(e) => { setKotExclusionItemSearch(e.target.value); setKotExclusionDropdownOpen(true); }}
                          onFocus={() => setKotExclusionDropdownOpen(true)}
                          style={{
                            width: '100%', padding: '8px 12px', fontSize: '12px', borderRadius: '6px',
                            border: '1px solid #d1d5db', boxSizing: 'border-box',
                          }}
                        />
                        {kotExclusionDropdownOpen && kotExclusionItemSearch && (
                          <div style={{
                            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10,
                            maxHeight: '200px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px',
                            background: 'white', border: '1px solid #d1d5db', borderRadius: '6px',
                            boxShadow: '0 4px 12px rgba(0,0,0,0.1)', marginTop: '4px', padding: '4px',
                          }}>
                            {kotExclusionMenuItems
                              .filter(item => item.name.toLowerCase().includes(kotExclusionItemSearch.toLowerCase()))
                              .slice(0, 30)
                              .map(item => {
                                const isExcluded = (printSettings.kotExcludedItemIds || []).includes(item.id);
                                const isCatExcluded = (printSettings.kotExcludedCategories || []).includes(item.categoryId);
                                return (
                                  <div
                                    key={item.id}
                                    onClick={() => {
                                      if (isCatExcluded) return;
                                      setPrintSettings(prev => {
                                        const current = prev.kotExcludedItemIds || [];
                                        const next = current.includes(item.id) ? current.filter(id => id !== item.id) : [...current, item.id];
                                        return { ...prev, kotExcludedItemIds: next };
                                      });
                                    }}
                                    style={{
                                      display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 10px',
                                      borderRadius: '6px', cursor: isCatExcluded ? 'default' : 'pointer',
                                      background: isExcluded || isCatExcluded ? '#fef2f2' : 'white',
                                      border: '1px solid', borderColor: isExcluded || isCatExcluded ? '#fca5a5' : '#e5e7eb',
                                      opacity: isCatExcluded ? 0.6 : 1,
                                    }}
                                  >
                                    <input type="checkbox" checked={isExcluded || isCatExcluded} readOnly
                                      style={{ accentColor: '#dc2626', cursor: isCatExcluded ? 'default' : 'pointer' }}
                                    />
                                    <span style={{ fontSize: '12px', fontWeight: 500, color: '#374151', flex: 1 }}>{item.name}</span>
                                    <span style={{ fontSize: '10px', color: '#9ca3af' }}>{item.category || ''}</span>
                                    {isCatExcluded && <span style={{ fontSize: '9px', color: '#ef4444', fontWeight: 600 }}>via category</span>}
                                  </div>
                                );
                              })}
                            {kotExclusionMenuItems.filter(item => item.name.toLowerCase().includes(kotExclusionItemSearch.toLowerCase())).length === 0 && (
                              <p style={{ fontSize: '11px', color: '#9ca3af', margin: 0, padding: '8px', textAlign: 'center' }}>No items found</p>
                            )}
                          </div>
                        )}
                      </div>
                      {/* Currently excluded items (always visible) */}
                      {(printSettings.kotExcludedItemIds || []).length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                          {kotExclusionMenuItems
                            .filter(item => (printSettings.kotExcludedItemIds || []).includes(item.id))
                            .map(item => (
                              <button
                                key={item.id}
                                onClick={() => {
                                  setPrintSettings(prev => ({
                                    ...prev,
                                    kotExcludedItemIds: (prev.kotExcludedItemIds || []).filter(id => id !== item.id)
                                  }));
                                }}
                                style={{
                                  padding: '4px 10px', fontSize: '11px', fontWeight: 600, borderRadius: '14px', cursor: 'pointer',
                                  border: '2px solid #dc2626', background: '#fef2f2', color: '#dc2626',
                                }}
                              >
                                ✕ {item.name}
                              </button>
                            ))}
                        </div>
                      )}

                      {/* Summary */}
                      {((printSettings.kotExcludedCategories || []).length > 0 || (printSettings.kotExcludedItemIds || []).length > 0) && (
                        <div style={{ marginTop: '12px', padding: '8px 10px', background: '#fef2f2', borderRadius: '6px', border: '1px solid #fca5a5' }}>
                          <p style={{ margin: 0, fontSize: '11px', color: '#991b1b', fontWeight: 600 }}>
                            {(printSettings.kotExcludedCategories || []).length} categories and {(printSettings.kotExcludedItemIds || []).length} items excluded from KOT
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* ── Bill & KOT Layout Visibility ── */}
                {(() => {
                  const billFields = [
                    { key: 'showAddress', label: 'Address' },
                    { key: 'showPhone', label: 'Phone' },
                    { key: 'showTable', label: 'Table' },
                    { key: 'showWaiter', label: 'Waiter' },
                    { key: 'showCustomer', label: 'Customer' },
                    { key: 'showCustomerPhone', label: 'Customer Phone' },
                    { key: 'showPayment', label: 'Payment' },
                    { key: 'showOrderType', label: 'Order Type' },
                    { key: 'showDelivery', label: 'Delivery' },
                    { key: 'showSubtotal', label: 'Subtotal' },
                    { key: 'showTaxBreakdown', label: 'Tax Lines' },
                    { key: 'showItemTaxBreakup', label: 'Item Tax Split' },
                    { key: 'showCovers', label: 'Covers' },
                    { key: 'showFooter', label: 'Thank-You Line' },
                    { key: 'showPoweredBy', label: 'Powered By' },
                    { key: 'showRevisedBillBanner', label: 'Revised Bill Banner' },
                  ];
                  const kotFields = [
                    { key: 'showKotTitle', label: 'KOT Title' },
                    { key: 'showRestaurantName', label: 'Restaurant' },
                    { key: 'showOrderNumber', label: 'Order #' },
                    { key: 'showTable', label: 'Table' },
                    { key: 'showCustomer', label: 'Customer' },
                    { key: 'showWaiter', label: 'Waiter' },
                    { key: 'showDate', label: 'Date' },
                    { key: 'showOrderType', label: 'Order Type' },
                    { key: 'showCovers', label: 'Covers' },
                  ];
                  const billHidden = billFields.filter(f => printSettings.billLayout?.[f.key] === false);
                  const kotHidden = kotFields.filter(f => printSettings.kotLayout?.[f.key] === false);
                  const totalHidden = billHidden.length + kotHidden.length;

                  const billExpanded = printSettings._uiBillExpanded;
                  const kotExpanded = printSettings._uiKotExpanded;

                  const toggleChip = (label, isOn, onClick) => (
                    <button key={label} onClick={onClick} style={{
                      display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '4px 10px',
                      borderRadius: '14px', border: '1px solid ' + (isOn ? '#bbf7d0' : '#fecaca'),
                      background: isOn ? '#f0fdf4' : '#fef2f2', cursor: 'pointer', fontSize: '12px',
                      color: isOn ? '#166534' : '#991b1b', fontWeight: 500, transition: 'all 0.15s',
                    }}>
                      <span style={{ fontSize: '10px' }}>{isOn ? '●' : '○'}</span>
                      {label}
                    </button>
                  );

                  return (
                    <div style={{ marginBottom: '20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                        <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: 0, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                          Receipt Layout
                        </p>
                        {totalHidden > 0 && (
                          <span style={{ fontSize: '11px', color: '#ef4444', background: '#fef2f2', padding: '2px 8px', borderRadius: '10px', fontWeight: 500 }}>
                            {totalHidden} hidden
                          </span>
                        )}
                      </div>

                      {/* Bill Sections */}
                      <div style={{ marginBottom: '10px', padding: '12px', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                        <div
                          onClick={() => setPrintSettings(prev => ({ ...prev, _uiBillExpanded: !prev._uiBillExpanded }))}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Bill Sections</span>
                            {billHidden.length > 0 ? (
                              <span style={{ fontSize: '11px', color: '#ef4444', fontWeight: 500 }}>
                                {billHidden.length} off: {billHidden.map(f => f.label).join(', ')}
                              </span>
                            ) : (
                              <span style={{ fontSize: '11px', color: '#22c55e', fontWeight: 500 }}>All shown</span>
                            )}
                          </div>
                          <span style={{ fontSize: '14px', color: '#9ca3af', transform: billExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
                        </div>
                        {billExpanded && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #e5e7eb' }}>
                            {billFields.map(({ key, label }) => {
                              // Item Tax Split, Customer Phone & Revised Bill Banner are opt-in (default OFF).
                              const defaultOn = (key === 'showCustomerPhone' || key === 'showItemTaxBreakup' || key === 'showRevisedBillBanner') ? false : true;
                              const isOn = printSettings.billLayout?.[key] ?? defaultOn;
                              return toggleChip(label, isOn, () => setPrintSettings(prev => ({
                                ...prev,
                                billLayout: { ...prev.billLayout, [key]: !(prev.billLayout?.[key] ?? defaultOn) }
                              })));
                            })}
                            {/* Style option (opt-in, default OFF) — bolds order-type value + item names. Not a hide-section, so excluded from the hidden count. */}
                            {toggleChip('Bold Type & Items', printSettings.billLayout?.boldBillLabels === true, () => setPrintSettings(prev => ({
                              ...prev,
                              billLayout: { ...prev.billLayout, boldBillLabels: !(prev.billLayout?.boldBillLabels === true) }
                            })))}
                          </div>
                        )}
                        {/* Receipt Address & Phone Overrides */}
                        {billExpanded && (
                          <div style={{ marginTop: '12px', paddingTop: '12px', borderTop: '1px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <p style={{ fontSize: '11px', color: '#6b7280', margin: 0, fontWeight: 600 }}>Receipt Overrides</p>
                            {(printSettings.billLayout?.showAddress ?? true) && (
                              <div>
                                <label style={{ fontSize: '11px', color: '#374151', fontWeight: 500, display: 'block', marginBottom: '4px' }}>Receipt Address</label>
                                <textarea
                                  value={printSettings.receiptAddress || ''}
                                  onChange={(e) => setPrintSettings(prev => ({ ...prev, receiptAddress: e.target.value }))}
                                  placeholder="Leave empty to use restaurant address"
                                  rows={2}
                                  style={{
                                    width: '100%', padding: '6px 8px', fontSize: '12px', border: '1px solid #d1d5db',
                                    borderRadius: '6px', resize: 'vertical', fontFamily: 'inherit', outline: 'none',
                                    boxSizing: 'border-box',
                                  }}
                                  onFocus={(e) => e.target.style.borderColor = '#6366f1'}
                                  onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                                />
                              </div>
                            )}
                            {(printSettings.billLayout?.showPhone ?? true) && (
                              <div>
                                <label style={{ fontSize: '11px', color: '#374151', fontWeight: 500, display: 'block', marginBottom: '4px' }}>Receipt Phone</label>
                                <input
                                  type="text"
                                  value={printSettings.receiptPhone || ''}
                                  onChange={(e) => setPrintSettings(prev => ({ ...prev, receiptPhone: e.target.value }))}
                                  placeholder="Leave empty to use restaurant phone"
                                  style={{
                                    width: '100%', padding: '6px 8px', fontSize: '12px', border: '1px solid #d1d5db',
                                    borderRadius: '6px', fontFamily: 'inherit', outline: 'none',
                                    boxSizing: 'border-box',
                                  }}
                                  onFocus={(e) => e.target.style.borderColor = '#6366f1'}
                                  onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                                />
                              </div>
                            )}
                            {/* Custom multi-line footer — prints on EVERY bill (website, bank details, notes…).
                                Independent of the "Thank-You Line" + "Powered By" toggles; empty = nothing. */}
                            <div>
                              <label style={{ fontSize: '11px', color: '#374151', fontWeight: 500, display: 'block', marginBottom: '4px' }}>Custom Footer</label>
                              <textarea
                                value={printSettings.billLayout?.footerText || ''}
                                onChange={(e) => setPrintSettings(prev => ({ ...prev, billLayout: { ...prev.billLayout, footerText: e.target.value } }))}
                                placeholder={"Extra lines printed at the bottom of every bill.\nE.g. website, bank details, GST note, thank-you message…"}
                                rows={3}
                                maxLength={600}
                                style={{
                                  width: '100%', padding: '6px 8px', fontSize: '12px', border: '1px solid #d1d5db',
                                  borderRadius: '6px', resize: 'vertical', fontFamily: 'inherit', outline: 'none',
                                  boxSizing: 'border-box', whiteSpace: 'pre-wrap',
                                }}
                                onFocus={(e) => e.target.style.borderColor = '#6366f1'}
                                onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                              />
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                                <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 500 }}>Alignment</span>
                                <select
                                  value={printSettings.billLayout?.footerAlign || 'center'}
                                  onChange={(e) => setPrintSettings(prev => ({ ...prev, billLayout: { ...prev.billLayout, footerAlign: e.target.value } }))}
                                  style={{ fontSize: '12px', padding: '4px 8px', border: '1px solid #d1d5db', borderRadius: '6px', outline: 'none', cursor: 'pointer' }}
                                >
                                  <option value="left">Left</option>
                                  <option value="center">Center</option>
                                  <option value="right">Right</option>
                                </select>
                              </div>
                              <p style={{ fontSize: '10px', color: '#9ca3af', margin: '4px 0 0' }}>Prints on every bill, below the totals. Leave empty to show nothing.</p>
                            </div>
                            {/* A line for the KIND of bill: pre-bill (not paid yet) vs final (paid). Bold, above the
                                footer lines. Empty = nothing. */}
                            {[
                              ['preBillFooterText', 'Pre-bill footer', 'E.g. This is not the original receipt', 'Prints only on pre-bills (before payment).'],
                              ['finalBillFooterText', 'Final bill footer', 'E.g. FINAL BILL', 'Prints only on the final bill (after payment), reprints included.'],
                            ].map(([key, label, ph, hint]) => (
                              <div key={key}>
                                <label style={{ fontSize: '11px', color: '#374151', fontWeight: 500, display: 'block', marginBottom: '4px' }}>{label}</label>
                                <textarea
                                  value={printSettings.billLayout?.[key] || ''}
                                  onChange={(e) => setPrintSettings(prev => ({ ...prev, billLayout: { ...prev.billLayout, [key]: e.target.value } }))}
                                  placeholder={ph}
                                  rows={2}
                                  maxLength={300}
                                  style={{
                                    width: '100%', padding: '6px 8px', fontSize: '12px', border: '1px solid #d1d5db',
                                    borderRadius: '6px', resize: 'vertical', fontFamily: 'inherit', outline: 'none',
                                    boxSizing: 'border-box', whiteSpace: 'pre-wrap',
                                  }}
                                  onFocus={(e) => e.target.style.borderColor = '#6366f1'}
                                  onBlur={(e) => e.target.style.borderColor = '#d1d5db'}
                                />
                                <p style={{ fontSize: '10px', color: '#9ca3af', margin: '4px 0 0' }}>{hint} Bold, above the footer. Leave empty to show nothing.</p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* KOT Sections */}
                      <div style={{ padding: '12px', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                        <div
                          onClick={() => setPrintSettings(prev => ({ ...prev, _uiKotExpanded: !prev._uiKotExpanded }))}
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer', userSelect: 'none' }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>KOT Sections</span>
                            {kotHidden.length > 0 ? (
                              <span style={{ fontSize: '11px', color: '#ef4444', fontWeight: 500 }}>
                                {kotHidden.length} off: {kotHidden.map(f => f.label).join(', ')}
                              </span>
                            ) : (
                              <span style={{ fontSize: '11px', color: '#22c55e', fontWeight: 500 }}>All shown</span>
                            )}
                          </div>
                          <span style={{ fontSize: '14px', color: '#9ca3af', transform: kotExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}>▼</span>
                        </div>
                        {kotExpanded && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '10px', paddingTop: '10px', borderTop: '1px solid #e5e7eb' }}>
                            {kotFields.map(({ key, label }) => {
                              const isOn = printSettings.kotLayout?.[key] ?? true;
                              return toggleChip(label, isOn, () => setPrintSettings(prev => ({
                                ...prev,
                                kotLayout: { ...prev.kotLayout, [key]: !(prev.kotLayout?.[key] ?? true) }
                              })));
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })()}

            </div>
            {/* /LEFT COLUMN end */}

            {/* RIGHT COLUMN — Bill Font Scale + Live Preview */}
            <div style={{ flex: '1', minWidth: '320px', position: 'sticky', top: '20px' }}>
              <div style={{
                border: '1px solid #e5e7eb',
                borderRadius: '16px',
                padding: '20px',
                backgroundColor: '#fafafa'
              }}>
                {/* Receipt Logo Section */}
                <div style={{ marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #e5e7eb' }}>
                  <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 8px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                    Receipt Logo
                  </p>
                  <p style={{ color: '#9ca3af', margin: '0 0 12px 0', fontSize: '12px' }}>
                    Upload your restaurant logo to display on printed bills and receipts.
                  </p>

                  {/* Logo Upload / Preview */}
                  {printSettings.receiptLogo?.url ? (
                    <div style={{ marginBottom: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '10px', border: '1px solid #e5e7eb', borderRadius: '10px', background: 'white' }}>
                        <img
                          src={printSettings.receiptLogo.url}
                          alt="Receipt logo"
                          style={{ width: '48px', height: '48px', objectFit: 'contain', borderRadius: '8px', border: '1px solid #f3f4f6' }}
                        />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <p style={{ margin: 0, fontSize: '12px', fontWeight: 600, color: '#374151' }}>Logo uploaded</p>
                          <p style={{ margin: '2px 0 0', fontSize: '11px', color: '#9ca3af' }}>Click replace to change</p>
                        </div>
                        <button
                          onClick={() => logoFileRef.current?.click()}
                          disabled={logoUploading}
                          style={{ padding: '6px 12px', fontSize: '11px', fontWeight: 600, border: '1px solid #d1d5db', borderRadius: '6px', background: 'white', color: '#374151', cursor: 'pointer' }}
                        >
                          Replace
                        </button>
                        <button
                          onClick={() => setPrintSettings(prev => ({ ...prev, receiptLogo: { ...prev.receiptLogo, url: '', enabled: false } }))}
                          style={{ padding: '6px', border: 'none', background: 'none', color: '#ef4444', cursor: 'pointer' }}
                        >
                          <FaTimes size={14} />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      onClick={() => !logoUploading && logoFileRef.current?.click()}
                      style={{
                        border: '2px dashed #d1d5db', borderRadius: '10px', padding: '20px', textAlign: 'center',
                        cursor: logoUploading ? 'wait' : 'pointer', marginBottom: '12px',
                        transition: 'all 0.2s', background: 'white'
                      }}
                    >
                      {logoUploading ? (
                        <FaSpinner className="spin" size={24} style={{ color: '#ef4444', marginBottom: '6px' }} />
                      ) : (
                        <FaCloudUploadAlt size={24} style={{ color: '#9ca3af', marginBottom: '6px' }} />
                      )}
                      <p style={{ margin: 0, fontSize: '12px', fontWeight: 600, color: '#6b7280' }}>
                        {logoUploading ? 'Uploading...' : 'Click to upload logo'}
                      </p>
                      <p style={{ margin: '4px 0 0', fontSize: '10px', color: '#9ca3af' }}>
                        JPEG, PNG, WebP — Max 5MB
                      </p>
                    </div>
                  )}
                  <input
                    ref={logoFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/jpg,image/webp"
                    style={{ display: 'none' }}
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      const allowed = ['image/jpeg', 'image/png', 'image/jpg', 'image/webp'];
                      if (!allowed.includes(file.type)) { alert('Only JPEG, PNG, WebP images allowed.'); return; }
                      if (file.size > 5 * 1024 * 1024) { alert('File too large. Max 5MB.'); return; }
                      setLogoUploading(true);
                      try {
                        const formData = new FormData();
                        formData.append('image', file);
                        const res = await apiClient.uploadImage(formData);
                        if (res.imageUrl) {
                          setPrintSettings(prev => ({
                            ...prev,
                            receiptLogo: { ...(prev.receiptLogo || {}), url: res.imageUrl, enabled: true, position: prev.receiptLogo?.position || 'center', size: prev.receiptLogo?.size || 80, nameAlignment: prev.receiptLogo?.nameAlignment || 'center' }
                          }));
                        }
                      } catch (err) {
                        console.error('Logo upload error:', err);
                        alert('Failed to upload logo. Please try again.');
                      } finally {
                        setLogoUploading(false);
                      }
                    }}
                  />

                  {/* Enable toggle */}
                  {printSettings.receiptLogo?.url && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                      <span style={{ fontSize: '12px', fontWeight: 600, color: '#374151' }}>Show logo on receipt</span>
                      <button
                        onClick={() => setPrintSettings(prev => ({ ...prev, receiptLogo: { ...prev.receiptLogo, enabled: !prev.receiptLogo?.enabled } }))}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
                      >
                        {printSettings.receiptLogo?.enabled
                          ? <FaToggleOn size={24} style={{ color: '#16a34a' }} />
                          : <FaToggleOff size={24} style={{ color: '#d1d5db' }} />
                        }
                      </button>
                    </div>
                  )}

                  {/* Logo Position */}
                  {printSettings.receiptLogo?.url && printSettings.receiptLogo?.enabled && (
                    <>
                      <div style={{ marginBottom: '12px' }}>
                        <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 6px 0' }}>Logo Position</p>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          {['left', 'center', 'right'].map(pos => (
                            <button
                              key={pos}
                              onClick={() => setPrintSettings(prev => ({ ...prev, receiptLogo: { ...prev.receiptLogo, position: pos } }))}
                              style={{
                                flex: 1, padding: '6px 0', fontSize: '11px', fontWeight: 600, borderRadius: '6px', cursor: 'pointer',
                                border: (printSettings.receiptLogo?.position || 'center') === pos ? '2px solid #111827' : '1px solid #e5e7eb',
                                background: (printSettings.receiptLogo?.position || 'center') === pos ? '#f9fafb' : 'white',
                                color: (printSettings.receiptLogo?.position || 'center') === pos ? '#111827' : '#6b7280',
                                textTransform: 'capitalize'
                              }}
                            >
                              {pos}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Logo Size */}
                      <div style={{ marginBottom: '12px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                          <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: 0 }}>Logo Size</p>
                          <span style={{ fontSize: '11px', fontWeight: 700, color: '#111827' }}>{printSettings.receiptLogo?.size || 80}px</span>
                        </div>
                        <input
                          type="range"
                          min="30"
                          max="400"
                          step="5"
                          value={printSettings.receiptLogo?.size || 80}
                          onChange={(e) => setPrintSettings(prev => ({ ...prev, receiptLogo: { ...prev.receiptLogo, size: parseInt(e.target.value) } }))}
                          style={{ width: '100%', height: '4px', borderRadius: '2px', appearance: 'none', WebkitAppearance: 'none', background: '#e5e7eb', outline: 'none', cursor: 'pointer' }}
                        />
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '2px' }}>
                          <span style={{ fontSize: '9px', color: '#9ca3af' }}>30px</span>
                          <span style={{ fontSize: '9px', color: '#9ca3af' }}>400px</span>
                        </div>
                      </div>

                      {/* Restaurant Name Alignment */}
                      <div>
                        <p style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', margin: '0 0 6px 0' }}>Restaurant Name Alignment</p>
                        <div style={{ display: 'flex', gap: '4px' }}>
                          {['left', 'center', 'right'].map(pos => (
                            <button
                              key={pos}
                              onClick={() => setPrintSettings(prev => ({ ...prev, receiptLogo: { ...prev.receiptLogo, nameAlignment: pos } }))}
                              style={{
                                flex: 1, padding: '6px 0', fontSize: '11px', fontWeight: 600, borderRadius: '6px', cursor: 'pointer',
                                border: (printSettings.receiptLogo?.nameAlignment || 'center') === pos ? '2px solid #111827' : '1px solid #e5e7eb',
                                background: (printSettings.receiptLogo?.nameAlignment || 'center') === pos ? '#f9fafb' : 'white',
                                color: (printSettings.receiptLogo?.nameAlignment || 'center') === pos ? '#111827' : '#6b7280',
                                textTransform: 'capitalize'
                              }}
                            >
                              {pos}
                            </button>
                          ))}
                        </div>
                      </div>
                    </>
                  )}
                </div>

                {/* ── Compact Print Settings ── */}
                <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Print Settings
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', marginBottom: '20px' }}>

                  {/* Paper Size — pill selector */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Paper Size</span>
                    <div style={{ display: 'flex', gap: '4px', background: '#f3f4f6', borderRadius: '8px', padding: '3px' }}>
                      {[80, 58].map(w => (
                        <button
                          key={w}
                          onClick={() => setPrintSettings(prev => ({ ...prev, printerWidth: w }))}
                          style={{
                            padding: '5px 14px', fontSize: '12px', fontWeight: '600', borderRadius: '6px', border: 'none', cursor: 'pointer',
                            background: (printSettings.printerWidth || 80) === w ? 'white' : 'transparent',
                            color: (printSettings.printerWidth || 80) === w ? '#ef4444' : '#6b7280',
                            boxShadow: (printSettings.printerWidth || 80) === w ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                          }}
                        >
                          {w}mm
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Font Size — compact slider */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>{printSettings.kotFontScale ? 'Bill Font Size' : 'Font Size (Bill + KOT)'}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: '#111827', background: '#f3f4f6', borderRadius: '6px', padding: '2px 8px' }}>
                          {printSettings.billFontScale || 100}%
                        </span>
                        {(printSettings.billFontScale || 100) !== 100 && (
                          <button onClick={() => setPrintSettings(prev => ({ ...prev, billFontScale: 100 }))} style={{ fontSize: '10px', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontWeight: '600', textDecoration: 'underline', padding: 0 }}>Reset</button>
                        )}
                      </div>
                    </div>
                    <input type="range" min="50" max="150" step="5" value={printSettings.billFontScale || 100}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, billFontScale: parseInt(e.target.value) }))}
                      style={{ width: '100%', height: '4px', borderRadius: '2px', appearance: 'none', WebkitAppearance: 'none', background: `linear-gradient(to right, #ef4444 0%, #ef4444 ${((printSettings.billFontScale || 100) - 50)}%, #e5e7eb ${((printSettings.billFontScale || 100) - 50)}%, #e5e7eb 100%)`, outline: 'none', cursor: 'pointer' }}
                    />
                  </div>

                  {/* KOT Font Size — its own size; unset = same as the bill */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>KOT Font Size</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: '#111827', background: '#f3f4f6', borderRadius: '6px', padding: '2px 8px' }}>
                          {printSettings.kotFontScale ? `${printSettings.kotFontScale}%` : `Same as bill (${printSettings.billFontScale || 100}%)`}
                        </span>
                        {!!printSettings.kotFontScale && (
                          <button onClick={() => setPrintSettings(prev => ({ ...prev, kotFontScale: null }))} style={{ fontSize: '10px', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontWeight: '600', textDecoration: 'underline', padding: 0 }}>Same as bill</button>
                        )}
                      </div>
                    </div>
                    <input type="range" min="50" max="150" step="5" value={printSettings.kotFontScale || printSettings.billFontScale || 100}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, kotFontScale: parseInt(e.target.value) }))}
                      style={{ width: '100%', height: '4px', borderRadius: '2px', appearance: 'none', WebkitAppearance: 'none', background: `linear-gradient(to right, #ef4444 0%, #ef4444 ${((printSettings.kotFontScale || printSettings.billFontScale || 100) - 50)}%, #e5e7eb ${((printSettings.kotFontScale || printSettings.billFontScale || 100) - 50)}%, #e5e7eb 100%)`, outline: 'none', cursor: 'pointer' }}
                    />
                  </div>

                  {/* Font Family — dropdown */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Font Family</span>
                    <select
                      value={printSettings.billFontFamily || 'default'}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, billFontFamily: e.target.value }))}
                      style={{ fontSize: '12px', padding: '5px 28px 5px 10px', borderRadius: '6px', border: '1px solid #d1d5db', background: 'white', color: '#111827', fontWeight: '600', cursor: 'pointer', appearance: 'auto' }}
                    >
                      {PRINT_FONTS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
                    </select>
                  </div>

                  {/* Print Width — compact slider */}
                  {(() => {
                    const range = getContentWidthRange(printSettings.printerWidth || 80);
                    const val = printSettings.printContentWidth || range.default;
                    return (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Print Width</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <span style={{ fontSize: '13px', fontWeight: '700', color: '#111827', background: '#f3f4f6', borderRadius: '6px', padding: '2px 8px' }}>
                              {val}mm
                            </span>
                            {val !== range.default && (
                              <button onClick={() => setPrintSettings(prev => ({ ...prev, printContentWidth: range.default }))} style={{ fontSize: '10px', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontWeight: '600', textDecoration: 'underline', padding: 0 }}>Reset</button>
                            )}
                          </div>
                        </div>
                        <input type="range" min={range.min} max={range.max} step="1" value={val}
                          onChange={(e) => setPrintSettings(prev => ({ ...prev, printContentWidth: parseInt(e.target.value) }))}
                          style={{ width: '100%', height: '4px', borderRadius: '2px', appearance: 'none', WebkitAppearance: 'none', background: `linear-gradient(to right, #ef4444 0%, #ef4444 ${((val - range.min) * 100) / (range.max - range.min)}%, #e5e7eb ${((val - range.min) * 100) / (range.max - range.min)}%, #e5e7eb 100%)`, outline: 'none', cursor: 'pointer' }}
                        />
                      </div>
                    );
                  })()}

                  {/* Left Margin — compact slider */}
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                      <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Left Margin</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '13px', fontWeight: '700', color: '#111827', background: '#f3f4f6', borderRadius: '6px', padding: '2px 8px' }}>
                          {printSettings.printLeftMargin ?? 2}mm
                        </span>
                        {(printSettings.printLeftMargin ?? 2) !== 2 && (
                          <button onClick={() => setPrintSettings(prev => ({ ...prev, printLeftMargin: 2 }))} style={{ fontSize: '10px', color: '#ef4444', background: 'none', border: 'none', cursor: 'pointer', fontWeight: '600', textDecoration: 'underline', padding: 0 }}>Reset</button>
                        )}
                      </div>
                    </div>
                    <input type="range" min="0" max="10" step="1" value={printSettings.printLeftMargin ?? 2}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, printLeftMargin: parseInt(e.target.value) }))}
                      style={{ width: '100%', height: '4px', borderRadius: '2px', appearance: 'none', WebkitAppearance: 'none', background: `linear-gradient(to right, #ef4444 0%, #ef4444 ${((printSettings.printLeftMargin ?? 2) * 100) / 10}%, #e5e7eb ${((printSettings.printLeftMargin ?? 2) * 100) / 10}%, #e5e7eb 100%)`, outline: 'none', cursor: 'pointer' }}
                    />
                  </div>

                  {/* KOT Template — dropdown */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>KOT Template</span>
                    <select
                      value={printSettings.kotTemplate || 'classic'}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, kotTemplate: e.target.value }))}
                      style={{ fontSize: '12px', padding: '5px 28px 5px 10px', borderRadius: '6px', border: '1px solid #d1d5db', background: 'white', color: '#111827', fontWeight: '600', cursor: 'pointer', appearance: 'auto' }}
                    >
                      {KOT_TEMPLATE_LIST.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>

                  {/* Print Language — English / Arabic / Dual */}
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151', display: 'block', marginBottom: '6px' }}>Print Language</span>
                    <div style={{ display: 'flex', borderRadius: 10, overflow: 'hidden', border: '1.5px solid #e2e8f0' }}>
                      {[
                        { value: 'en', label: 'English' },
                        { value: 'ar', label: 'Arabic' },
                        { value: 'dual', label: 'Dual (EN + AR)' },
                      ].map(opt => (
                        <button
                          key={opt.value}
                          onClick={() => {
                            setPrintSettings(prev => ({ ...prev, printLanguage: opt.value }));
                            if ((opt.value === 'ar' || opt.value === 'dual') && !generatingArabicNames && selectedRestaurant?.id) {
                              setGeneratingArabicNames(true);
                              setArabicNamesStatus(null);
                              apiClient.generateArabicNames(selectedRestaurant.id).then(resp => {
                                setArabicNamesStatus(resp.success ? (resp.updatedCount > 0 ? `✓ Generated Arabic names for ${resp.updatedCount} menu items` : '✓ All menu items already have Arabic names') : 'Failed to generate Arabic names');
                              }).catch(() => {
                                setArabicNamesStatus('Failed to generate Arabic names');
                              }).finally(() => setGeneratingArabicNames(false));
                            }
                          }}
                          style={{
                            flex: 1, padding: '7px 4px', fontSize: '11px', fontWeight: 600, border: 'none', cursor: 'pointer',
                            background: (printSettings.printLanguage || 'en') === opt.value ? '#2563eb' : '#fff',
                            color: (printSettings.printLanguage || 'en') === opt.value ? '#fff' : '#64748b',
                            transition: 'all 0.15s',
                          }}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    {generatingArabicNames && (
                      <div style={{ marginTop: '8px', padding: '8px 12px', background: '#eff6ff', borderRadius: '8px', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '11px', color: '#1e40af', fontWeight: '500' }}>
                        <span style={{ display: 'inline-block', width: '12px', height: '12px', border: '2px solid #3b82f6', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                        Generating Arabic names for menu items...
                        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
                      </div>
                    )}
                    {!generatingArabicNames && arabicNamesStatus && (
                      <div style={{ marginTop: '8px', padding: '8px 12px', background: arabicNamesStatus.startsWith('✓') ? '#f0fdf4' : '#fef2f2', borderRadius: '8px', border: `1px solid ${arabicNamesStatus.startsWith('✓') ? '#bbf7d0' : '#fecaca'}`, fontSize: '11px', color: arabicNamesStatus.startsWith('✓') ? '#166534' : '#991b1b', fontWeight: '500' }}>
                        {arabicNamesStatus}
                      </div>
                    )}
                  </div>

                  {/* Bill Template — dropdown */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Bill Template</span>
                    <select
                      value={printSettings.billTemplate || 'classic'}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, billTemplate: e.target.value }))}
                      style={{ fontSize: '12px', padding: '5px 28px 5px 10px', borderRadius: '6px', border: '1px solid #d1d5db', background: 'white', color: '#111827', fontWeight: '600', cursor: 'pointer', appearance: 'auto' }}
                    >
                      {BILL_TEMPLATE_LIST.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                    </select>
                  </div>

                  {/* Bill Item Name — language for bilingual "English / local-script" names (e.g. Tamil).
                      Default 'both' = unchanged; English/Local trims to one script so long dual-language
                      names don't wrap. Affects the printed BILL only (the KOT has its own setting below). */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>Bill Item Name</span>
                    <select
                      value={printSettings.billNameLanguage || 'both'}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, billNameLanguage: e.target.value }))}
                      style={{ fontSize: '12px', padding: '5px 28px 5px 10px', borderRadius: '6px', border: '1px solid #d1d5db', background: 'white', color: '#111827', fontWeight: '600', cursor: 'pointer', appearance: 'auto' }}
                    >
                      <option value="both">Both (English + local)</option>
                      <option value="english">English only</option>
                      <option value="local">Local only</option>
                    </select>
                  </div>

                  {/* KOT Item Name — same choice for the kitchen ticket, set separately from the bill
                      (e.g. English bill for guests, Tamil KOT for the kitchen). Default 'both' = unchanged. */}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#374151' }}>KOT Item Name</span>
                    <select
                      value={printSettings.kotNameLanguage || 'both'}
                      onChange={(e) => setPrintSettings(prev => ({ ...prev, kotNameLanguage: e.target.value }))}
                      style={{ fontSize: '12px', padding: '5px 28px 5px 10px', borderRadius: '6px', border: '1px solid #d1d5db', background: 'white', color: '#111827', fontWeight: '600', cursor: 'pointer', appearance: 'auto' }}
                    >
                      <option value="both">Both (English + local)</option>
                      <option value="english">English only</option>
                      <option value="local">Local only</option>
                    </select>
                  </div>

                </div>

                {/* Live preview — KOT and Bill side by side */}
                {(() => {
                  const rName = selectedRestaurant?.name || 'My Restaurant';

                  // Sample KOT data
                  const sampleKotData = {
                    restaurantName: rName,
                    restaurantPhone: '+91 98765 43210',
                    orderId: 'ORD-2048',
                    dailyOrderId: '1042',
                    tableNumber: 'T-5',
                    roomNumber: '',
                    floorName: 'Ground Floor',
                    customerName: '',
                    orderType: 'Dine In',
                    waiterName: 'Rahul',
                    specialInstructions: 'No onion in Butter Chicken',
                    items: [
                      { name: 'Butter Chicken', quantity: 1, price: 320, categoryName: 'Main Course', variant: 'Full', notes: '' },
                      { name: 'Garlic Naan', quantity: 2, price: 45, categoryName: 'Breads', variant: '', notes: '' },
                      { name: 'Masala Dosa', quantity: 1, price: 120, categoryName: 'South Indian', variant: '', notes: 'Extra chutney' },
                    ],
                    removedItems: [],
                    isIncremental: false,
                    currencySymbol: selectedRestaurant?.currencySymbol || '₹',
                  };

                  // Sample Bill data
                  const sampleBillData = {
                    restaurantName: rName,
                    dailyOrderId: '1042',
                    id: 'INV-2048',
                    currencySymbol: selectedRestaurant?.currencySymbol || '₹',
                    restaurantAddress: printSettings.receiptAddress || selectedRestaurant?.address || '',
                    restaurantPhone: printSettings.receiptPhone || selectedRestaurant?.phone || '',
                    restaurantEmail: selectedRestaurant?.email || '',
                    gstin: selectedRestaurant?.gstin || '',
                    showGstOnInvoice: selectedRestaurant?.showGstOnInvoice || false,
                    fssai: selectedRestaurant?.fssai || '',
                    showFssaiOnInvoice: selectedRestaurant?.showFssaiOnInvoice || false,
                    tableNumber: 'T-5',
                    floorName: 'Ground Floor',
                    customerName: 'Walk-in',
                    waiterName: 'Rahul',
                    paymentMethod: 'cash',
                    items: [
                      { name: 'Butter Chicken', quantity: 1, price: 320, total: 320, categoryName: 'Main Course', variant: 'Full' },
                      { name: 'Garlic Naan', quantity: 2, price: 45, total: 90, categoryName: 'Breads' },
                      { name: 'Masala Dosa', quantity: 1, price: 120, total: 120, categoryName: 'South Indian' },
                    ],
                    subtotal: 530,
                    ...(() => {
                      // Sample tax follows the restaurant's real settings (dine-in sample bill).
                      const t = previewTax;
                      const taxes = (t?.enabled && Array.isArray(t.taxes) ? t.taxes : [])
                        .filter(x => x && x.enabled && Number(x.rate) > 0
                          && (!Array.isArray(x.orderTypes) || x.orderTypes.length === 0 || x.orderTypes.some(o => String(o).toLowerCase().replace(/[_\s]+/g, '-') === 'dine-in')));
                      const incl = t?.taxInclusivePricing === true;
                      const rate = taxes.reduce((s, x) => s + Number(x.rate), 0);
                      const r2 = (n) => Math.round(n * 100) / 100;
                      const lines = taxes.map(x => ({ name: x.name || 'Tax', rate: Number(x.rate), amount: r2(incl ? 530 * Number(x.rate) / (100 + rate) : 530 * Number(x.rate) / 100), inclusive: incl }));
                      const added = incl ? 0 : lines.reduce((s, x) => s + x.amount, 0);
                      return {
                        taxBreakdown: lines,
                        taxInclusiveMode: lines.length ? (incl ? 'inclusive' : 'exclusive') : 'exclusive',
                        showInclusiveTaxOnBill: t?.showInclusiveTaxOnBill !== false,
                        grandTotal: r2(530 + added),
                        changeReturned: r2(600 - (530 + added)),
                      };
                    })(),
                    offerDiscount: 0,
                    manualDiscount: 0,
                    loyaltyDiscount: 0,
                    couponDiscount: 0,
                    serviceChargeAmount: 0,
                    tipAmount: 0,
                    roundOffAmount: 0,
                    cashReceived: 600,
                  };

                  const kotHtml = renderKOT(sampleKotData, printSettings, {});
                  const billHtml = renderBill(splitIndiaGst({ ...sampleBillData, countryCode: selectedRestaurant?.currencySettings?.countryCode || selectedRestaurant?.countryCode }), printSettings, {}); // GST → CGST + SGST like real Indian bills

                  // Visual representation of paper vs content area
                  const paperW = printSettings.printerWidth || 80;
                  const contentRange = getContentWidthRange(paperW);
                  const contentW = printSettings.printContentWidth || contentRange.default;
                  const leftMargin = printSettings.printLeftMargin ?? 2;
                  // Convert mm to percentage of paper width for visual indicator
                  const leftMarginPct = (leftMargin / paperW) * 100;
                  const contentPct = (contentW / paperW) * 100;
                  const rightGapPct = 100 - leftMarginPct - contentPct;

                  return (
                    <div>
                      <p style={{ fontSize: '11px', fontWeight: '600', color: '#9ca3af', margin: '0 0 8px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                        Live Preview ({paperW}mm)
                      </p>

                      {/* Paper layout visualizer */}
                      <div style={{ marginBottom: '12px', padding: '8px', background: '#f9fafb', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                          <span style={{ fontSize: '10px', color: '#9ca3af' }}>Paper: {paperW}mm</span>
                          <span style={{ fontSize: '10px', color: '#9ca3af' }}>Content: {contentW}mm | Margin: {leftMargin}mm</span>
                        </div>
                        <div style={{ display: 'flex', height: '14px', borderRadius: '4px', overflow: 'hidden', border: '1px solid #d1d5db', background: '#e5e7eb' }}>
                          {leftMargin > 0 && (
                            <div style={{ width: `${leftMarginPct}%`, background: '#fecaca', borderRight: '1px dashed #ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                              <span style={{ fontSize: '8px', color: '#dc2626', fontWeight: '700' }}>{leftMargin}</span>
                            </div>
                          )}
                          <div style={{ width: `${contentPct}%`, background: '#bbf7d0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <span style={{ fontSize: '8px', color: '#16a34a', fontWeight: '700' }}>{contentW}mm</span>
                          </div>
                          {rightGapPct > 1 && (
                            <div style={{ flex: 1, background: '#e5e7eb' }} />
                          )}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: '10px' }}>
                        {[
                          { label: 'KOT', html: kotHtml },
                          { label: 'Bill', html: billHtml },
                        ].map(preview => (
                          <div key={preview.label} style={{ flex: 1, minWidth: 0 }}>
                            <p style={{ fontSize: '10px', fontWeight: '700', color: '#6b7280', margin: '0 0 4px 0', textTransform: 'uppercase', textAlign: 'center', letterSpacing: '0.05em' }}>{preview.label}</p>
                            {/* Outer = paper edge (gray bg). Inner left gap = left margin visual. */}
                            <div style={{
                              maxHeight: '600px',
                              overflowY: 'auto',
                              border: '1px solid #d1d5db',
                              borderRadius: '6px',
                              boxShadow: '0 2px 8px rgba(0,0,0,0.08)',
                              background: '#f3f4f6',
                              display: 'flex',
                            }}>
                              {/* Left margin indicator */}
                              {leftMargin > 0 && (
                                <div style={{
                                  width: `${leftMarginPct}%`,
                                  minWidth: `${Math.max(leftMargin * 2, 4)}px`,
                                  flexShrink: 0,
                                  background: 'repeating-linear-gradient(45deg, transparent, transparent 3px, #fecaca 3px, #fecaca 4px)',
                                  borderRight: '1px dashed #ef4444',
                                }} />
                              )}
                              {/* Content area */}
                              <div style={{ flex: 1, background: 'white', minWidth: 0 }}>
                                <iframe
                                  srcDoc={preview.html}
                                  title={`${preview.label} preview`}
                                  style={{ width: '100%', minHeight: '500px', border: 'none', display: 'block' }}
                                  sandbox="allow-same-origin"
                                />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          {/* /RIGHT COLUMN end */}
          </div>
          {/* /Two-column flex end — but we continue left column content below for small screens */}

          {/* Print Stations — Kitchen Routing (hidden on Electron/Capacitor where NativePrinterSettings handles it) */}
          {!isElectron() && <PrintStationManager restaurantId={selectedRestaurant?.id} />}

          {/* Future Settings */}
          <div style={{ marginBottom: '24px', maxWidth: '640px' }}>
            <p style={{ fontSize: '13px', fontWeight: '600', color: '#9ca3af', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Coming Soon
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', opacity: 0.6 }}>
              {settingsConfig.filter(s => s.section === 'future').map((setting) => (
                <SettingToggle key={setting.key} setting={setting} printSettings={printSettings} toggleSetting={toggleSetting} disabled />
              ))}
            </div>
          </div>

          {/* Download KOT Printer App */}
          <div style={{ marginBottom: '24px', maxWidth: '640px' }}>
            <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 12px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Download KOT Printer App
            </p>
            {installerUrlsLoading ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '16px', color: '#6b7280', fontSize: '14px' }}>
                <FaSpinner className="spin" size={18} style={{ color: '#ef4444' }} />
                Loading...
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Auto-selected primary: recommended for user's device */}
                {(platform.isWindows && installerUrls.windowsUrl) || (platform.isMac && installerUrls.macUrl) ? (
                  <div style={{
                    padding: '14px 18px',
                    borderRadius: '12px',
                    border: '1px solid #111827',
                    background: 'linear-gradient(135deg, #fdf2f8, #fef2f2)',
                    boxShadow: '0 4px 12px rgba(236,72,153,0.2)'
                  }}>
                    <p style={{ fontSize: '12px', fontWeight: '600', color: '#6b7280', margin: '0 0 8px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      Recommended for your device
                    </p>
                    <a
                      href={platform.isWindows ? installerUrls.windowsUrl : installerUrls.macUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '10px',
                        padding: '12px 20px',
                        background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                        color: 'white',
                        borderRadius: '10px',
                        fontWeight: '600',
                        fontSize: '15px',
                        textDecoration: 'none',
                        cursor: 'pointer',
                        boxShadow: '0 4px 14px rgba(236,72,153,0.35)'
                      }}
                    >
                      <FaDownload size={18} />
                      {platform.isWindows ? 'Download for Windows (.exe)' : 'Download for Mac (.dmg)'}
                    </a>
                  </div>
                ) : null}
                {/* Or choose any platform */}
                <p style={{ fontSize: '12px', fontWeight: '600', color: '#9ca3af', margin: 0 }}>
                  Or download for another platform
                </p>
                <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                  {/* Windows card */}
                  <div
                    style={{
                      flex: '1',
                      minWidth: '200px',
                      padding: '16px',
                      borderRadius: '12px',
                      border: platform.isWindows ? '1px solid #111827' : '1px solid #e5e7eb',
                      background: platform.isWindows ? 'linear-gradient(135deg, #fdf2f8, #fef2f2)' : '#fafafa',
                      boxShadow: platform.isWindows ? '0 4px 12px rgba(236,72,153,0.2)' : 'none'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                      <FaWindows size={20} style={{ color: '#0078d4' }} />
                      <span style={{ fontWeight: '600', color: '#1f2937' }}>Windows</span>
                      {platform.isWindows && (
                        <span style={{ fontSize: '11px', fontWeight: '600', color: '#ef4444', textTransform: 'uppercase' }}>Your device</span>
                      )}
                    </div>
                    {installerUrls.windowsUrl ? (
                      <a
                        href={installerUrls.windowsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                          color: 'white',
                          borderRadius: '8px',
                          fontWeight: '600',
                          fontSize: '13px',
                          textDecoration: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        <FaDownload size={12} />
                        Download .exe
                      </a>
                    ) : (
                      <a
                        href="https://drive.google.com/file/d/11nkyOrv6TbIUj19cF4h_yifHCrK02MWS/view?usp=sharing"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                          color: 'white',
                          borderRadius: '8px',
                          fontWeight: '600',
                          fontSize: '13px',
                          textDecoration: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        <FaDownload size={12} />
                        Download .exe
                      </a>
                    )}
                  </div>
                  {/* Mac card */}
                  <div
                    style={{
                      flex: '1',
                      minWidth: '200px',
                      padding: '16px',
                      borderRadius: '12px',
                      border: platform.isMac ? '1px solid #111827' : '1px solid #e5e7eb',
                      background: platform.isMac ? 'linear-gradient(135deg, #fdf2f8, #fef2f2)' : '#fafafa',
                      boxShadow: platform.isMac ? '0 4px 12px rgba(236,72,153,0.2)' : 'none'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                      <FaApple size={20} style={{ color: '#555' }} />
                      <span style={{ fontWeight: '600', color: '#1f2937' }}>Mac</span>
                      {platform.isMac && (
                        <span style={{ fontSize: '11px', fontWeight: '600', color: '#ef4444', textTransform: 'uppercase' }}>Your device</span>
                      )}
                    </div>
                    {installerUrls.macUrl ? (
                      <a
                        href={installerUrls.macUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                          color: 'white',
                          borderRadius: '8px',
                          fontWeight: '600',
                          fontSize: '13px',
                          textDecoration: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        <FaDownload size={12} />
                        Download .dmg
                      </a>
                    ) : (
                      <a
                        href="https://drive.google.com/file/d/11nkyOrv6TbIUj19cF4h_yifHCrK02MWS/view?usp=sharing"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '8px 14px',
                          background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                          color: 'white',
                          borderRadius: '8px',
                          fontWeight: '600',
                          fontSize: '13px',
                          textDecoration: 'none',
                          cursor: 'pointer'
                        }}
                      >
                        <FaDownload size={12} />
                        Download .dmg
                      </a>
                    )}
                  </div>
                </div>
                {isOwner && (
                  <Link
                    href="/dineopenprintupload/upload"
                    style={{
                      fontSize: '13px',
                      color: '#ef4444',
                      fontWeight: '600',
                      textDecoration: 'none'
                    }}
                  >
                    Upload new installers (owner only)
                  </Link>
                )}
              </div>
            )}
          </div>

          {/* Save Button (bottom) */}
          <div style={{ marginTop: '8px', maxWidth: '640px' }}>
            <button
              onClick={savePrintSettings}
              disabled={saving}
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                padding: '14px 28px',
                background: saving ? '#d1d5db' : '#111827',
                color: 'white', border: 'none', borderRadius: '10px',
                fontSize: '14px', fontWeight: 600,
                cursor: saving ? 'not-allowed' : 'pointer',
                boxShadow: saving ? 'none' : '0 4px 14px rgba(236,72,153,0.35)',
                transition: 'all 0.2s', width: '100%'
              }}
            >
              {saving ? <><FaSpinner className="spin" size={16} /> Saving...</> : <><FaSave size={16} /> Save Print Settings</>}
            </button>
          </div>
        </>
      ) : (
        <div style={{ textAlign: 'center', padding: '40px 0', color: '#6b7280' }}>
          <FaStore size={48} style={{ marginBottom: '16px', opacity: 0.5 }} />
          <p style={{ fontSize: '16px', margin: 0 }}>
            Please select a restaurant to manage print settings
          </p>
        </div>
      )}
    </div>
  );
};

/** App Download Tab — Online (cloud) + Offline (local-server) desktop apps, each with
 *  Windows .exe + Mac .dmg. Links go to the backend resolver, which always redirects to
 *  the LATEST installer for that app + platform (no GitHub page, no manual link edits). */
function AppDownloadTab() {
  const apiBase = (apiClient && apiClient.baseURL) || getApiBase();
  const dl = (app, platform, arch) => `${apiBase}/api/download/desktop?app=${app}&platform=${platform}${arch ? `&arch=${arch}` : ''}`;

  // Desktop-only: the version this app ran before the current one, for one-step rollback.
  const [verInfo, setVerInfo] = useState(null);   // { current, previous, appKind, platform }
  const [confirmRevert, setConfirmRevert] = useState(false);
  // Latest published Android APK (version + versioned download URL) from GitHub releases.
  const [apkInfo, setApkInfo] = useState({ version: '', url: '' });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (typeof window !== 'undefined' && window.electronAPI?.getVersionInfo) {
          const info = await window.electronAPI.getVersionInfo();
          if (alive) setVerInfo(info || null);
        }
      } catch { /* web build or older app: no revert UI */ }
    })();
    return () => { alive = false; };
  }, []);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const r = await fetch('https://api.github.com/repos/vivek7189/dine-app2/releases?per_page=15', { headers: { Accept: 'application/vnd.github+json' } });
        if (!r.ok) return;
        const rels = await r.json();
        // newest release with a vX.Y.Z tag that ships an .apk
        const rel = (Array.isArray(rels) ? rels : []).find(x => /^v?\d+\.\d+/.test(x.tag_name || '') && (x.assets || []).some(a => /\.apk$/i.test(a.name)));
        if (!rel) return;
        const version = (rel.tag_name || '').replace(/^v/, '');
        const assets = rel.assets || [];
        const asset = assets.find(a => /DineOpen-Waiter-[\d.]+\.apk$/i.test(a.name)) || assets.find(a => /\.apk$/i.test(a.name));
        if (alive && version && asset) setApkInfo({ version, url: asset.browser_download_url });
      } catch { /* keep stable fallback */ }
    })();
    return () => { alive = false; };
  }, []);
  const revertUrl = verInfo?.previous
    ? `${apiBase}/api/download/desktop?app=${verInfo.appKind || 'online'}&platform=${verInfo.platform || 'win'}&version=${verInfo.previous}`
    : '';

  const btnStyle = (bg, shadow) => ({
    display: 'inline-flex', alignItems: 'center', gap: '8px',
    padding: '11px 20px', background: bg, color: 'white',
    borderRadius: '10px', fontWeight: '600', fontSize: '13.5px',
    textDecoration: 'none', cursor: 'pointer', boxShadow: shadow, transition: 'transform 0.15s',
  });
  const platformBtns = (app) => (
    <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
      <a href={dl(app, 'win')} target="_blank" rel="noopener noreferrer" style={btnStyle('linear-gradient(135deg, #0078d4, #005a9e)', '0 4px 14px rgba(0,120,212,0.3)')}>
        <FaWindows size={14} /> Windows (.exe)
      </a>
      {/* An Intel Mac can't open the Apple-chip build ("not supported on this Mac"), so offer both. */}
      <a href={dl(app, 'mac', 'arm64')} target="_blank" rel="noopener noreferrer" style={btnStyle('linear-gradient(135deg, #333, #111)', '0 4px 14px rgba(0,0,0,0.2)')}>
        <FaApple size={14} /> Mac · Apple chip
      </a>
      <a href={dl(app, 'mac', 'x64')} target="_blank" rel="noopener noreferrer" style={btnStyle('linear-gradient(135deg, #4b5563, #1f2937)', '0 4px 14px rgba(0,0,0,0.2)')}>
        <FaApple size={14} /> Mac · Intel
      </a>
      <div style={{ width: '100%', fontSize: '12px', color: '#6b7280' }}>
        Mac: Apple menu → About This Mac. Chip: Apple M… → Apple chip; Processor: Intel → Intel.
      </div>
    </div>
  );
  const appCard = ({ emoji, iconBg, title, subtitle, desc, app }) => (
    <div style={{ flex: '1', minWidth: '300px', padding: '24px', borderRadius: '16px', border: '1px solid #e5e7eb', background: '#fff', boxShadow: '0 2px 12px rgba(0,0,0,0.06)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '10px' }}>
        <div style={{ width: '46px', height: '46px', borderRadius: '13px', background: iconBg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '22px' }}>{emoji}</div>
        <div>
          <div style={{ fontWeight: '700', fontSize: '17px', color: '#111827' }}>{title}</div>
          <div style={{ fontSize: '12px', color: '#9ca3af' }}>{subtitle}</div>
        </div>
      </div>
      <p style={{ fontSize: '13px', color: '#6b7280', margin: '0 0 18px 0', lineHeight: '1.5' }}>{desc}</p>
      {platformBtns(app)}
    </div>
  );

  return (
    <div style={{ maxWidth: '860px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '8px' }}>
        <div style={{ width: '48px', height: '48px', borderRadius: '14px', background: 'linear-gradient(135deg, #ef4444, #dc2626)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <FaDownload size={22} color="white" />
        </div>
        <div>
          <h2 style={{ margin: 0, fontSize: '22px', fontWeight: '700', color: '#111827' }}>Download DineOpen POS</h2>
          <p style={{ margin: 0, fontSize: '14px', color: '#6b7280' }}>
            Two desktop apps — pick the one that fits your setup. You always get the latest version.
          </p>
        </div>
      </div>

      <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', marginTop: '24px' }}>
        {appCard({
          emoji: '☁️', iconBg: '#eff6ff',
          title: 'Online POS (Cloud)',
          subtitle: 'Windows & Mac · always synced',
          desc: 'Best with reliable internet — every sale, menu and report syncs to the cloud in real time. Recommended for most restaurants.',
          app: 'online',
        })}
        {appCard({
          emoji: '🖥️', iconBg: '#f0fdf4',
          title: 'Offline POS (Local Server)',
          subtitle: 'Windows & Mac · works without internet',
          desc: 'Runs on your own machine and keeps billing even when the internet is down (your terminals connect over the local network). Ideal for busy or low-connectivity venues.',
          app: 'server',
        })}
      </div>

      {/* Revert to previous version — desktop app only, shown when a prior version is known */}
      {verInfo?.previous && (
        <div style={{ marginTop: '24px', padding: '18px 20px', borderRadius: '14px', border: '1px solid #fde68a', background: '#fffbeb' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
            <span style={{ fontSize: '18px' }}>↩️</span>
            <div style={{ fontWeight: '700', fontSize: '15px', color: '#92400e' }}>Roll back to the previous version</div>
          </div>
          <p style={{ fontSize: '13px', color: '#92400e', margin: '0 0 6px 0', lineHeight: '1.5' }}>
            You&apos;re running <b>v{verInfo.current}</b>. If this version is causing problems, you can go back to the
            version you had before — <b>v{verInfo.previous}</b>. Download it below and run the installer; it replaces the
            current version.
          </p>
          {verInfo.appKind === 'server' && (
            <p style={{ fontSize: '12px', color: '#b45309', margin: '0 0 12px 0', lineHeight: '1.45' }}>
              ⚠️ This is the Local Server app. If a recent update changed how data is stored, going back may require a
              re-sync. Take a backup first if you&apos;re unsure.
            </p>
          )}
          {!confirmRevert ? (
            <button
              onClick={() => setConfirmRevert(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 18px', background: '#d97706', color: 'white', border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '13.5px', cursor: 'pointer' }}
            >
              ↩️ Revert to v{verInfo.previous}
            </button>
          ) : (
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
              <a
                href={revertUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setConfirmRevert(false)}
                style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '10px 18px', background: '#d97706', color: 'white', borderRadius: '10px', fontWeight: '600', fontSize: '13.5px', textDecoration: 'none', cursor: 'pointer' }}
              >
                <FaDownload size={13} /> Download v{verInfo.previous} installer
              </a>
              <button
                onClick={() => setConfirmRevert(false)}
                style={{ padding: '10px 16px', background: '#fff', color: '#92400e', border: '1px solid #fcd34d', borderRadius: '10px', fontWeight: '600', fontSize: '13px', cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {/* Phase 5 — assign this till its terminal number (multi-terminal only; self-hides off the local-server app) */}
      <TerminalNumberSetting />

      {/* Mobile / Waiter App Section */}
      <div style={{ marginTop: '28px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
          <FaMobileAlt size={16} style={{ color: '#6b7280' }} />
          <div style={{ fontWeight: '600', fontSize: '15px', color: '#374151' }}>Waiter &amp; POS App</div>
        </div>
        <div style={{ display: 'flex', gap: '16px', flexWrap: 'wrap' }}>
          <a
            href="https://apps.apple.com/in/app/dineopen-restaurant-billing/id6761518444"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'flex', alignItems: 'center', gap: '16px',
              padding: '20px 24px', borderRadius: '16px',
              background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
              textDecoration: 'none', cursor: 'pointer',
              boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
              transition: 'transform 0.15s, box-shadow 0.15s',
              maxWidth: '400px', flex: '1', minWidth: '260px',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 8px 30px rgba(0,0,0,0.25)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 20px rgba(0,0,0,0.15)'; }}
          >
            <FaApple size={36} style={{ color: 'white', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.7)', fontWeight: '500', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Download on the</div>
              <div style={{ fontSize: '20px', color: 'white', fontWeight: '700', lineHeight: '1.2' }}>App Store</div>
            </div>
          </a>
          <a
            href="https://www.dineopen.com/download/android"
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'flex', alignItems: 'center', gap: '16px',
              padding: '20px 24px', borderRadius: '16px',
              background: 'linear-gradient(135deg, #1b5e20 0%, #2e7d32 50%, #388e3c 100%)',
              textDecoration: 'none', cursor: 'pointer',
              boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
              transition: 'transform 0.15s, box-shadow 0.15s',
              maxWidth: '400px', flex: '1', minWidth: '260px',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-2px)'; e.currentTarget.style.boxShadow = '0 8px 30px rgba(0,0,0,0.25)'; }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 4px 20px rgba(0,0,0,0.15)'; }}
          >
            <FaAndroid size={36} style={{ color: 'white', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: '11px', color: 'rgba(255,255,255,0.7)', fontWeight: '500', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Download</div>
              <div style={{ fontSize: '20px', color: 'white', fontWeight: '700', lineHeight: '1.2' }}>Android APK{apkInfo.version ? <span style={{ fontSize: '12px', fontWeight: 600, opacity: 0.85 }}> · v{apkInfo.version}</span> : ''}</div>
            </div>
          </a>
        </div>
      </div>

      {/* Installation instructions */}
      <div style={{ marginTop: '28px', padding: '20px 24px', borderRadius: '12px', background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
        <div style={{ fontWeight: '600', fontSize: '14px', color: '#15803d', marginBottom: '10px' }}>Installation Instructions</div>
        <div style={{ display: 'flex', gap: '32px', flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontWeight: '600', fontSize: '13px', color: '#374151', marginBottom: '6px' }}>Windows</div>
            <ol style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: '#374151', lineHeight: '1.8' }}>
              <li>Download the .exe file from the link above</li>
              <li>Double-click the downloaded file to install</li>
              <li>If Windows SmartScreen appears, click <strong>&ldquo;More info&rdquo;</strong> then <strong>&ldquo;Run anyway&rdquo;</strong></li>
              <li>Log in with your DineOpen account and start billing</li>
            </ol>
          </div>
          <div>
            <div style={{ fontWeight: '600', fontSize: '13px', color: '#374151', marginBottom: '6px' }}>Mac</div>
            <ol style={{ margin: 0, paddingLeft: '20px', fontSize: '13px', color: '#374151', lineHeight: '1.8' }}>
              <li>Download the .dmg file from the link above</li>
              <li>Open the .dmg and drag DineOpen POS to Applications</li>
              <li>Double-click the app to open &mdash; it&apos;s signed and notarized by Apple</li>
              <li>Log in with your DineOpen account and start billing</li>
            </ol>
          </div>
        </div>
      </div>

      <AutoUpdateSection />
    </div>
  );
}

/** Auto-Update Settings — only rendered inside Tauri desktop app */
function AutoUpdateSection() {
  const [enabled, setEnabled] = useState(false);
  const [version, setVersion] = useState(null);
  const [checking, setChecking] = useState(false);
  const [updateStatus, setUpdateStatus] = useState(null); // 'up-to-date' | 'downloading' | 'ready' | 'error'
  const [updateVersion, setUpdateVersion] = useState(null);
  const [isDesktop, setIsDesktop] = useState(false);

  useEffect(() => {
    const desktop = isTauri() || isElectron();
    setIsDesktop(desktop);
    if (!desktop) return;
    setEnabled(isAutoUpdateEnabled());
    getAppVersion().then(v => setVersion(v));
  }, []);

  if (!isDesktop) return null;

  const handleToggle = () => {
    const newVal = !enabled;
    setEnabled(newVal);
    setAutoUpdateEnabled(newVal);
  };

  const handleCheckNow = async () => {
    setChecking(true);
    setUpdateStatus(null);
    const result = await checkForUpdates({
      autoInstall: true,
      onUpdateFound: ({ version: v }) => {
        setUpdateVersion(v);
        setUpdateStatus('downloading');
      },
      onUpToDate: () => setUpdateStatus('up-to-date'),
      onError: () => setUpdateStatus('error'),
    });
    if (result?.installed) {
      setUpdateStatus('ready');
      setUpdateVersion(result.version);
    }
    setChecking(false);
  };

  return (
    <div style={{
      marginTop: '28px',
      padding: '24px',
      borderRadius: '12px',
      background: '#fff',
      border: '1px solid #e5e7eb',
      boxShadow: '0 2px 12px rgba(0,0,0,0.06)',
    }}>
      <div style={{ fontWeight: '700', fontSize: '16px', color: '#111827', marginBottom: '16px' }}>
        Automatic Updates
      </div>

      {/* Version display */}
      {version && (
        <div style={{ fontSize: '13px', color: '#6b7280', marginBottom: '16px' }}>
          Current version: <strong>v{version}</strong>
        </div>
      )}

      {/* Toggle */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
        <div>
          <div style={{ fontSize: '14px', fontWeight: '600', color: '#374151' }}>Auto-update on startup</div>
          <div style={{ fontSize: '12px', color: '#9ca3af' }}>Automatically check and install updates when the app launches</div>
        </div>
        <button
          onClick={handleToggle}
          style={{
            width: '44px', height: '24px', borderRadius: '12px', border: 'none', cursor: 'pointer',
            background: enabled ? '#22c55e' : '#d1d5db',
            position: 'relative', transition: 'background 0.2s',
          }}
        >
          <div style={{
            width: '18px', height: '18px', borderRadius: '50%', background: 'white',
            position: 'absolute', top: '3px', left: enabled ? '23px' : '3px',
            transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)',
          }} />
        </button>
      </div>

      {/* Manual check button */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
        <button
          onClick={handleCheckNow}
          disabled={checking}
          style={{
            padding: '8px 18px', background: checking ? '#9ca3af' : '#3b82f6', color: 'white',
            border: 'none', borderRadius: '8px', fontWeight: '600', fontSize: '13px',
            cursor: checking ? 'default' : 'pointer',
          }}
        >
          {checking ? 'Checking...' : 'Check for Updates'}
        </button>

        {updateStatus === 'up-to-date' && (
          <span style={{ fontSize: '13px', color: '#16a34a', fontWeight: '500' }}>App is up to date</span>
        )}
        {updateStatus === 'downloading' && (
          <span style={{ fontSize: '13px', color: '#3b82f6', fontWeight: '500' }}>Downloading v{updateVersion}...</span>
        )}
        {updateStatus === 'ready' && (
          <span style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <span style={{ fontSize: '13px', color: '#16a34a', fontWeight: '500' }}>v{updateVersion} ready!</span>
            <button
              onClick={() => restartApp()}
              style={{
                padding: '6px 14px', background: '#22c55e', color: 'white',
                border: 'none', borderRadius: '6px', fontWeight: '600', fontSize: '12px', cursor: 'pointer',
              }}
            >
              Restart Now
            </button>
          </span>
        )}
        {updateStatus === 'error' && (
          <span style={{ fontSize: '13px', color: '#ef4444', fontWeight: '500' }}>Failed to check for updates</span>
        )}
      </div>
    </div>
  );
}

// Staff gender (optional) — stored as male / female / other.
const STAFF_GENDER_OPTIONS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
];
const staffGenderLabel = (g) => (STAFF_GENDER_OPTIONS.find(o => o.value === g) || {}).label || '';

function StaffGenderPicker({ value, onChange }) {
  return (
    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
      {STAFF_GENDER_OPTIONS.map(o => {
        const on = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(on ? '' : o.value)}
            style={{
              padding: '8px 16px', borderRadius: '999px', fontSize: '13px', fontWeight: on ? 600 : 500, cursor: 'pointer',
              border: on ? '1px solid #ef4444' : '1px solid #e5e7eb',
              background: on ? '#fef2f2' : '#fff', color: on ? '#b91c1c' : '#374151'
            }}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const Admin = () => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { formatCurrency } = useCurrency();
  const tabFromUrl = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState(tabFromUrl || 'settings');
  const [settings, setSettings] = useState(null);
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [restaurants, setRestaurants] = useState([]);
  const [staff, setStaff] = useState([]);
  // Floors for the captain-assignment section of a staff member (was never declared here →
  // opening a captain crashed the whole page with "floors is not defined").
  const [floors, setFloors] = useState([]);
  // Derive unique roles from staff + predefined roles (supports dynamically added roles)
  const allRoles = useMemo(() => {
    const base = ['owner', 'manager', 'admin', 'waiter', 'cashier', 'employee'];
    const fromStaff = staff.map(s => (s.role || '').toLowerCase()).filter(Boolean);
    return [...new Set([...base, ...fromStaff])];
  }, [staff]);
  const [menuItems, setMenuItems] = useState([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [offersSelectedRestaurant, setOffersSelectedRestaurant] = useState(null); // null = use selectedRestaurant
  const [loading, setLoading] = useState(false);
  const [showAddRestaurantModal, setShowAddRestaurantModal] = useState(false);
  const [showAddStaffModal, setShowAddStaffModal] = useState(false);
  const [showBulkStaffUpload, setShowBulkStaffUpload] = useState(false);
  const [selectedStaff, setSelectedStaff] = useState(null);
  const [editingStaff, setEditingStaff] = useState(false);
  const [editStaffForm, setEditStaffForm] = useState({ name: '', phone: '', email: '', role: '', pageAccess: {} });
  const [newPermSearch, setNewPermSearch] = useState('');
  const [newPermDropdownOpen, setNewPermDropdownOpen] = useState(false);
  const [editPermSearch, setEditPermSearch] = useState('');
  const [editPermDropdownOpen, setEditPermDropdownOpen] = useState(false);
  const newPermDropdownRef = useRef(null);
  const editPermDropdownRef = useRef(null);
  useEffect(() => {
    const handleClickOutside = (e) => {
      if (newPermDropdownRef.current && !newPermDropdownRef.current.contains(e.target)) {
        setNewPermDropdownOpen(false);
      }
      if (editPermDropdownRef.current && !editPermDropdownRef.current.contains(e.target)) {
        setEditPermDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);
  const [editStaffSaving, setEditStaffSaving] = useState(false);
  const [staffRestaurants, setStaffRestaurants] = useState([]);
  const [loadingStaffRestaurants, setLoadingStaffRestaurants] = useState(false);
  const [staffViewMode, setStaffViewMode] = useState('card');
  const [subRestaurants, setSubRestaurants] = useState([]);
  const [feedbackSettings, setFeedbackSettings] = useState({ whatsappAutoSend: false, qrOnBill: false, defaultFormId: '' });
  const [feedbackForms, setFeedbackForms] = useState([]);
  const [loadingFeedbackSettings, setLoadingFeedbackSettings] = useState(false);
  const [savingFeedbackSettings, setSavingFeedbackSettings] = useState(false);
  const [feedbackSaveMsg, setFeedbackSaveMsg] = useState(null);
  const [loadingSubRestaurants, setLoadingSubRestaurants] = useState(false);
  const [showAddSubRestaurantModal, setShowAddSubRestaurantModal] = useState(false);
  const [editingSubRestaurant, setEditingSubRestaurant] = useState(null);
  const [subRestaurantForm, setSubRestaurantForm] = useState({ name: '', description: '', menuMode: 'shared', tableMode: 'shared', assignedSections: [], assignedFloorIds: [] });
  const [searchTerm, setSearchTerm] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [newRestaurant, setNewRestaurant] = useState({
    name: '', description: '', address: '', city: '',
    phone: '', email: '', cuisine: '', businessType: 'restaurant',
    legalBusinessName: '', gstin: '', staffCount: '', seatingCapacity: ''
  });
  const [showEditRestaurantModal, setShowEditRestaurantModal] = useState(false);
  const [editRestaurant, setEditRestaurant] = useState({
    id: '', name: '', description: '', address: '', city: '',
    phone: '', email: '', cuisine: '', businessType: 'restaurant',
    legalBusinessName: '', gstin: '', staffCount: '', seatingCapacity: ''
  });
  const [editLoading, setEditLoading] = useState(false);

  // SYNC: Keep in sync with dine-backend/index.js and dine-app/components/StaffManagement.js
  const ROLE_DEFAULT_PAGE_ACCESS = {
    admin:    { dashboard:true, history:true, tables:true, menu:true, analytics:true, inventory:true, kot:true, admin:{ settings:true, tax:true, pricing:true, payments:true, billingSettings:true, currency:true, print:true, features:true, restaurants:true, staff:true, orderManagement:true, offers:true, loyalty:true, googleReviews:true, whatsapp:true }, completeBill:true, invoice:true, customers:true, offers:true, printer:true, calendar:true },
    manager:  { dashboard:true, history:true, tables:true, menu:true, analytics:true, inventory:{ read:true, add:true, update:true, delete:false }, kot:true, admin:false, completeBill:true, invoice:true, customers:true, offers:true, printer:true, calendar:true },
    waiter:   { dashboard:true, history:true, tables:{ read:true, add:false, update:true, delete:false, reset:false }, menu:true, analytics:false, inventory:false, kot:false, admin:false, completeBill:false, invoice:false, customers:false, offers:false, printer:true, calendar:true, orders:{ read:true, update:true, cancel:true, refund:false, completeBill:false } },
    cashier:  { dashboard:true, history:true, tables:false, menu:true, analytics:false, inventory:false, kot:false, admin:false, completeBill:true, invoice:true, customers:false, offers:false, printer:true, calendar:true },
    employee: { dashboard:true, history:true, tables:{ read:true, add:false, update:false, delete:false, reset:false }, menu:true, analytics:false, inventory:false, kot:false, admin:false, completeBill:false, invoice:false, customers:false, offers:false, printer:true, calendar:true },
    captain:  { dashboard:true, history:true, tables:{ read:true, add:false, update:true, delete:false, reset:true }, menu:true, analytics:false, inventory:false, kot:true, admin:false, completeBill:true, invoice:false, customers:false, offers:false, printer:true, calendar:true, orders:{ read:true, update:true, cancel:true, refund:true, completeBill:true } },
    sales:    { dashboard:true, history:true, tables:false, menu:true, analytics:false, inventory:false, kot:false, admin:false, completeBill:false, invoice:false, customers:true, offers:true, printer:true, calendar:true },
    // Kitchen screen login — the KOT screen only (the server enforces it).
    kitchen_display: { dashboard:false, history:false, tables:false, menu:false, analytics:false, inventory:false, kot:true, admin:false, completeBill:false, invoice:false, customers:false, offers:false, printer:false, calendar:false },
  };

  const ROLE_DESCRIPTIONS = {
    admin:    'Full access — same as owner. Ideal for co-owners or business partners. Can manage all restaurants, staff, and settings.',
    manager:  'Elevated staff with access to most features. Cannot access admin settings by default.',
    waiter:   'Service staff. Basic access to tables, orders, and menu.',
    cashier:  'Billing-focused staff. Access to POS, orders, and invoices.',
    captain:  'Floor supervisor. Manages waiters and tables in assigned sections. Can override orders, void/comp items, and approve discounts.',
    employee: 'Basic staff. Only gets access to what you explicitly grant.',
    sales:    'Sales staff. Access to customers and offers by default.',
    kitchen_display: 'A login for a kitchen screen: opens only the KOT screen (full screen). Cannot bill, change prices or see sales.',
  };

  const [newStaff, setNewStaff] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    gender: '',
    username: '',
    role: 'employee',
    startDate: new Date().toISOString().split('T')[0],
    additionalRestaurantIds: [],
    extraRoles: [],
    pageAccess: {
      dashboard: true,
      history: true,
      tables: true,
      menu: true,
      analytics: false,
      inventory: false,
      kot: false,
      admin: false,
      completeBill: false,
      invoice: false,
      customers: false,
      offers: false
    }
  });
  const [showPassword, setShowPassword] = useState({});
  const [customRoles, setCustomRoles] = useState(['employee', 'waiter', 'captain', 'cashier', 'manager', 'sales', 'admin', 'kitchen_display']);
  const [shiftExtraRoles, setShiftExtraRoles] = useState([]);
  const [showStaffActivity, setShowStaffActivity] = useState(false);
  // Role picker options: built-ins + roles added this session (customRoles), then every role the
  // restaurant's staff already have (chef, parcel, …) and the Shifts → Roles list — so a custom role
  // no longer vanishes after a reload. Platform / owner roles are never offered.
  const staffRoleOptions = useMemo(() => {
    const norm = (r) => String(r || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const blocked = (r) => ['owner', 'co-owner', 'customer', 'custom'].includes(r) || /(super|sub)[-_ ]?admin/.test(r);
    const seen = new Set();
    const out = [];
    const add = (r) => { const x = norm(r); if (x && !blocked(x) && !seen.has(x)) { seen.add(x); out.push(x); } };
    customRoles.forEach(add);
    const extra = [];
    (staff || []).forEach(m => extra.push(m && m.role));
    (shiftExtraRoles || []).forEach(r => extra.push(r));
    extra.map(norm).filter(Boolean).sort().forEach(add);
    return out;
  }, [customRoles, staff, shiftExtraRoles]);
  const roleLabel = (r) => String(r || '').toLowerCase() === 'kitchen_display' ? 'Kitchen display (KOT screen)'
    : String(r || '').toLowerCase() === 'stall_owner' ? 'Stall owner (food court)'
    : String(r || '').replace(/\b\w/g, c => c.toUpperCase());
  // Role options are lowercase; a staff member saved as "Chef" must still show as selected and keep
  // their spelling when re-picked (was: no chip selected, and saving changed it to "chef").
  const sameRole = (a, b) => String(a || '').trim().toLowerCase().replace(/\s+/g, ' ') === String(b || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const [newCustomRole, setNewCustomRole] = useState('');
  const [currentUserRole, setCurrentUserRole] = useState('owner');
  const [copiedCredentials, setCopiedCredentials] = useState({});
  const [showResetPasswordModal, setShowResetPasswordModal] = useState(false);
  const [staffForReset, setStaffForReset] = useState(null);
  const [resetPasswordMode, setResetPasswordMode] = useState('generate'); // 'generate' | 'set'
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetUsername, setResetUsername] = useState('');
  const [resetLoading, setResetLoading] = useState(false);
  const [resetResult, setResetResult] = useState(null); // { temporaryPassword, loginId, username } after generate
  const [showResetTempPassword, setShowResetTempPassword] = useState(false);
  const [showResetTypedPassword, setShowResetTypedPassword] = useState(false);
  // Terminal PIN management (shared-terminal lock)
  const [pinStaff, setPinStaff] = useState(null); // member whose PIN is being managed
  const [pinMode, setPinMode] = useState('set'); // 'set' | 'generate' | 'disable'
  const [pinValue, setPinValue] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinResult, setPinResult] = useState(null); // { pin } after set/generate
  // Owner/admin's OWN terminal-unlock PIN (they aren't in the staff list)
  const [currentUserId, setCurrentUserId] = useState(null);
  const [myTerminalPin, setMyTerminalPin] = useState('');
  const [savingMyPin, setSavingMyPin] = useState(false);
  const [isMobile, setIsMobile] = useState(false);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [isClient, setIsClient] = useState(false);
  const [orderManagementSeqEnabled, setOrderManagementSeqEnabled] = useState(false);
  const [orderManagementSaving, setOrderManagementSaving] = useState(false);
  const [notifyOwnerOnCancelWA, setNotifyOwnerOnCancelWA] = useState(false);
  const [notifyOwnerOnCancelWASaving, setNotifyOwnerOnCancelWASaving] = useState(false);
  // Edit Completed Orders
  const [editCompletedSearch, setEditCompletedSearch] = useState('');
  const [editCompletedSearching, setEditCompletedSearching] = useState(false);
  const [editCompletedSearchResults, setEditCompletedSearchResults] = useState([]);
  const [editCompletedPermittedUsers, setEditCompletedPermittedUsers] = useState([]);
  const [editCompletedTogglingId, setEditCompletedTogglingId] = useState(null);
  const [currentLang, setCurrentLang] = useState('en');
  const [posSettings, setPosSettings] = useState({});
  // "Own prices" for custom order types (GLOVO / BOLT / UBER): the price rule of the same name.
  const [otPricing, setOtPricing] = useState(null);       // { enabled, rules } once loaded
  const [otPricingBusy, setOtPricingBusy] = useState(null); // order type id being switched
  const [otPricingMsg, setOtPricingMsg] = useState('');
  const freshPricing = async (rid) => {
    apiClient.invalidateCache(`/api/restaurants/${rid}/pricing-settings`);
    const res = await apiClient.getPricingSettings(rid);
    const mp = res?.settings?.multiPricing || {};
    return { enabled: mp.enabled === true, rules: Array.isArray(mp.rules) ? mp.rules.map(r => ({ ...r })) : [] };
  };
  useEffect(() => {
    const rid = selectedRestaurant?.id;
    setOtPricing(null);
    if (!rid) return;
    let alive = true;
    freshPricing(rid).then(p => { if (alive) setOtPricing(p); }).catch(() => { if (alive) setOtPricing({ enabled: false, rules: [], error: true }); });
    return () => { alive = false; };
  }, [selectedRestaurant?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Switch "Own prices" for one custom order type: creates (or switches back on) the price rule with
  // the same name — every POS / app version already prices the order type from it. Off only
  // switches the rule off; its item prices are kept and come back when switched on again.
  const setOwnPrices = async (type, on) => {
    const rid = selectedRestaurant?.id;
    if (!rid || otPricingBusy) return;
    setOtPricingBusy(type.id);
    setOtPricingMsg('');
    try {
      const cur = await freshPricing(rid);
      const rules = cur.rules;
      let enabled = cur.enabled;
      const match = ruleForOrderType(rules, type);
      if (on) {
        if (match && (match.tableMappings || []).length) {
          alert(`"${match.name}" is already a dine-in area linked to floors. Rename this order type or that area first.`);
          return;
        }
        if (!enabled) {
          const others = rules.filter(r => r !== match && r.isActive !== false);
          if (others.length && !window.confirm(`Turning on prices for ${type.label} also switches your saved price rules back on: ${others.map(r => r.name).join(', ')}.\n\nContinue?`)) return;
          enabled = true;
        }
        if (match) match.isActive = true; else rules.push(newOrderTypeRule(type, rules));
      } else {
        if (!match || match.isActive === false) { setOtPricing(cur); return; }
        match.isActive = false;
      }
      await apiClient.updatePricingSettings(rid, { multiPricing: { enabled, rules } });
      setOtPricing({ enabled, rules });
      setOtPricingMsg(on ? `${type.label}: own prices on — set them per item in Menu (empty = Dine-In price).` : `${type.label}: own prices off (saved prices kept).`);
      setTimeout(() => setOtPricingMsg(''), 5000);
    } catch (e) {
      alert(e?.message || 'Could not save the price setting');
    } finally {
      setOtPricingBusy(null);
    }
  };
  // Add a custom order type — refused when the name is already used (an order type, a built-in, or
  // a dine-in area linked to floors — the same name would quietly share prices).
  const addCustomOrderType = (label) => {
    const clean = String(label || '').trim();
    if (!clean) return false;
    const n = normOT(clean);
    const list = Array.isArray(posSettings.orderTypes) ? posSettings.orderTypes : [];
    if (['dinein', 'takeaway', 'delivery'].includes(n) || list.some(t => normOT(t.id) === n || normOT(t.label) === n)) {
      alert(`"${clean}" is already an order type.`);
      return false;
    }
    const area = (otPricing?.rules || []).find(r => normOT(r.name) === n && (r.tableMappings || []).length);
    if (area) {
      alert(`"${clean}" is the name of a dine-in area (linked to floors) in Pricing Rules. Use a different name.`);
      return false;
    }
    const id = clean.toLowerCase().replace(/\s+/g, '-');
    setPosSettings(prev => {
      const cur = Array.isArray(prev.orderTypes) ? [...prev.orderTypes] : [
        { id: 'dine-in', label: 'Dine-in', enabled: true, builtIn: true },
        { id: 'takeaway', label: 'Takeaway', enabled: true, builtIn: true },
        { id: 'delivery', label: 'Delivery', enabled: true, builtIn: true },
      ];
      if (cur.some(t => t.id === id)) return prev;
      cur.push({ id, label: clean, enabled: true });
      return { ...prev, orderTypes: cur };
    });
    return true;
  };
  // The posSettings as loaded — saving sends only what was changed since (see handleSaveDashboardSettings).
  const posSettingsBaseRef = useRef({});
  const loadPosSettingsFrom = (saved) => {
    posSettingsBaseRef.current = saved || {};
    setPosSettings({ hideSearchBar: true, ...(saved || {}) });
  };
  const [posSettingsSaving, setPosSettingsSaving] = useState(false);
  // Whether THIS device/browser is currently switched to the staff-PIN keypad (localStorage, per-device).
  const [staffPinDeviceOn, setStaffPinDeviceOn] = useState(() => (typeof window !== 'undefined' ? isStaffPinMode() : false));
  const [businessType, setBusinessType] = useState('restaurant');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Notification & confirm modal
  const { showSuccess, showError, showWarning, showInfo, NotificationContainer: AdminNotifications } = useNotification();
  const [adminConfirm, setAdminConfirm] = useState({ open: false, title: '', message: '', onConfirm: null });
  // Full-screen saving overlay state
  const [generalSaving, setGeneralSaving] = useState(false);

  // Booking type toggles
  const [bookingSettings, setBookingSettings] = useState({ enableCatering: true, enableAdvanceOrder: true, enableVenueBooking: true });
  const [bookingSettingsSaving, setBookingSettingsSaving] = useState(false);

  // PIN settings state
  const [pinStatus, setPinStatus] = useState({ pinEnabled: false, pinUpdatedAt: null }); // LOGIN PIN
  const [approvalPinStatus, setApprovalPinStatus] = useState({ pinEnabled: false }); // APPROVAL PIN (unlock + edits)
  const [pinFormMode, setPinFormMode] = useState('idle'); // 'idle', 'set', 'change', 'disable'
  const [pinFormData, setPinFormData] = useState({ currentPin: '', newPin: '', confirmPin: '' });
  const [pinSaving, setPinSaving] = useState(false);
  const [pinMessage, setPinMessage] = useState({ type: '', text: '' });

  const loadPinStatus = async () => {
    try {
      const data = await apiClient.getPinStatus();
      setPinStatus({ pinEnabled: data.pinEnabled, pinUpdatedAt: data.pinUpdatedAt });
    } catch (err) {
      console.error('Failed to load PIN status:', err);
    }
    try {
      const ap = await apiClient.getApprovalPinStatus();
      setApprovalPinStatus({ pinEnabled: !!ap.pinEnabled });
    } catch (err) { /* approval-pin status is best-effort */ }
  };

  useEffect(() => {
    if (activeTab === 'settings') {
      loadPinStatus();
    }
  }, [activeTab]);

  const handlePinSubmit = async () => {
    setPinSaving(true);
    setPinMessage({ type: '', text: '' });
    try {
      if (pinFormMode === 'set') {
        if (!/^\d{5,10}$/.test(pinFormData.newPin)) {
          setPinMessage({ type: 'error', text: 'PIN must be 5-10 digits' });
          setPinSaving(false);
          return;
        }
        if (pinFormData.newPin !== pinFormData.confirmPin) {
          setPinMessage({ type: 'error', text: 'PINs do not match' });
          setPinSaving(false);
          return;
        }
        await apiClient.setPin(pinFormData.newPin, pinFormData.confirmPin);
        setPinMessage({ type: 'success', text: 'PIN enabled successfully!' });
      } else if (pinFormMode === 'change') {
        if (!/^\d{5,10}$/.test(pinFormData.newPin)) {
          setPinMessage({ type: 'error', text: 'New PIN must be 5-10 digits' });
          setPinSaving(false);
          return;
        }
        if (pinFormData.newPin !== pinFormData.confirmPin) {
          setPinMessage({ type: 'error', text: 'New PINs do not match' });
          setPinSaving(false);
          return;
        }
        await apiClient.changePin(pinFormData.currentPin, pinFormData.newPin, pinFormData.confirmPin);
        setPinMessage({ type: 'success', text: 'PIN changed successfully!' });
      } else if (pinFormMode === 'disable') {
        await apiClient.disablePin(pinFormData.currentPin);
        setPinMessage({ type: 'success', text: 'PIN login disabled' });
      }
      setPinFormData({ currentPin: '', newPin: '', confirmPin: '' });
      setPinFormMode('idle');
      await loadPinStatus();
    } catch (err) {
      setPinMessage({ type: 'error', text: err.message || err.error || 'Operation failed' });
    } finally {
      setPinSaving(false);
    }
  };

  // Features toggle state
  const [featureNotAllowed, setFeatureNotAllowed] = useState([]);
  const [featuresSaving, setFeaturesSaving] = useState(false);
  const [featuresMessage, setFeaturesMessage] = useState({ type: '', text: '' });

  const featureItems = [
    { id: 'pos', name: 'POS / Dashboard', icon: FaCashRegister, description: 'Point of sale billing screen', color: '#ef4444' },
    { id: 'orders', name: 'Order History', icon: FaClipboardList, description: 'View past orders and receipts', color: '#f59e0b' },
    { id: 'kot', name: 'Kitchen Orders (KOT)', icon: FaFire, description: 'Kitchen order ticket management', color: '#f97316' },
    { id: 'tables', name: 'Table Management', icon: FaChair, description: 'Manage restaurant tables and seating', color: '#3b82f6' },
    { id: 'menu', name: 'Menu Management', icon: FaUtensils, description: 'Add, edit and organize menu items', color: '#10b981' },
    { id: 'inventory', name: 'Inventory', icon: FaBoxes, description: 'Track stock and ingredients', color: '#059669' },
    { id: 'customers', name: 'Customers', icon: FaUsers, description: 'Customer database and insights', color: '#8b5cf6' },
    { id: 'shifts', name: 'Shifts', icon: FaCalendarAlt, description: 'Staff shift scheduling', color: '#f97316' },
    { id: 'billing', name: 'Billing & Plans', icon: FaCreditCard, description: 'Subscription and billing management', color: '#06b6d4' },
    { id: 'dineai', name: 'DineAI Studio', icon: FaRobot, description: 'AI-powered restaurant tools', color: '#6366f1' },
    { id: 'hotel', name: 'Hotel PMS', icon: FaBuilding, description: 'Hotel property management system', color: '#6366f1' },
    { id: 'invoice', name: 'Invoice & Billing', icon: FaFileInvoice, description: 'Professional invoicing, quotes, and expense tracking', color: '#0ea5e9' },
    { id: 'multiPricing', name: 'Multi-Tier Pricing', icon: FaLayerGroup, description: 'Per-item pricing for AC/Non-AC/Takeaway and custom rules', color: '#8b5cf6' },
    { id: 'google-reviews', name: 'Google Reviews', icon: FaGoogle, description: 'Manage, reply & collect Google Reviews', color: '#ea4335' },
    { id: 'parking', name: 'Parking Management', icon: FaParking, description: 'Vehicle parking lot management with tickets & QR scanning', color: '#0369a1' },
    { id: 'bookings', name: 'Bookings & Catering', icon: FaCalendarCheck, description: 'Advance orders, catering, and venue/hall booking management', color: '#ef4444' },
    { id: 'deliveryTracking', name: 'Delivery Tracking', icon: FaTruck, description: 'Assign riders, track deliveries in real-time', color: '#10b981' },
    { id: 'deliveryRealtimeTracking', name: 'Delivery Live Map', icon: FaMapMarkerAlt, description: 'Real-time GPS tracking on map (requires Delivery Tracking)', color: '#3b82f6' },
  ];

  useEffect(() => {
    if (activeTab === 'features') {
      (async () => {
        try {
          const data = await apiClient.getUserPageAccess();
          setFeatureNotAllowed(data.notAllowedPages || []);
        } catch (err) {
          console.error('Failed to load features:', err);
        }
      })();
    }
  }, [activeTab]);

  const toggleFeature = (id) => {
    setFeatureNotAllowed(prev =>
      prev.includes(id) ? prev.filter(p => p !== id) : [...prev, id]
    );
    setFeaturesMessage({ type: '', text: '' });
  };

  const handleSaveFeatures = async () => {
    setFeaturesSaving(true);
    setFeaturesMessage({ type: '', text: '' });
    try {
      await apiClient.updateFeatures(featureNotAllowed);
      localStorage.setItem('navNotAllowedPages', JSON.stringify(featureNotAllowed));
      window.dispatchEvent(new CustomEvent('featuresUpdated', { detail: { notAllowedPages: featureNotAllowed } }));
      // Sync parkingEnabled flag on restaurant document
      try {
        const user = JSON.parse(localStorage.getItem('user'));
        if (user?.restaurantId) {
          const parkingEnabled = !featureNotAllowed.includes('parking');
          const deliveryTrackingEnabled = !featureNotAllowed.includes('deliveryTracking');
          const deliveryRealtimeTracking = !featureNotAllowed.includes('deliveryRealtimeTracking');
          await apiClient.updateRestaurant(user.restaurantId, { parkingEnabled, deliveryTrackingEnabled, deliveryRealtimeTracking });
        }
      } catch (e) { /* ignore flag sync error */ }
      setFeaturesMessage({ type: 'success', text: 'Features updated! Sidebar refreshed.' });
    } catch (err) {
      setFeaturesMessage({ type: 'error', text: err.message || 'Failed to save features' });
    } finally {
      setFeaturesSaving(false);
    }
  };

  // Billing settings state
  const [billingSettings, setBillingSettings] = useState({
    serviceChargeEnabled: false,
    serviceChargeRate: 10,
    serviceChargeLabel: 'Service Charge',
    serviceChargeShowOnDashboard: false,
    serviceChargeAllowRateEdit: false,
    roundOffEnabled: false,
    roundOffTo: 1,
    tipsEnabled: false,
    tipPresets: [5, 10, 15, 20],
    cashTenderingEnabled: false,
    denominations: [10, 20, 50, 100, 200, 500, 2000],
    splitPaymentEnabled: false,
    splitBillEnabled: false,
    splitBillDefaultMethod: 'equal',
    splitBillMaxGuests: 10,
    settlementShowOnDashboard: true,
    settlementShowOnOrderHistory: false,
    settlementMethods: [
      { id: 'cash', label: 'Cash', enabled: true },
      { id: 'card', label: 'Card', enabled: true },
      { id: 'upi', label: 'UPI', enabled: true },
    ],
    partialPaymentEnabled: false,
    compVoidEnabled: false,
    compVoidRequiresPin: true,
    // Independent, default-OFF gate for the "Remove sent item?" (KOT-fired) void prompt.
    voidRemoveRequiresPin: false,
    managerPin: '',
    refundsEnabled: false,
    refundsRequireApproval: true,
    emailInvoiceEnabled: false,
    whatsappBillingEnabled: false,
    whatsappSendFrom: 'auto',
    whatsappOrderConfirmation: false,
    orderStatusRoles: [],
  });
  const [billingSaving, setBillingSaving] = useState(false);
  const [billingMessage, setBillingMessage] = useState({ type: '', text: '' });
  const [billingLoading, setBillingLoading] = useState(false);
  // True only once billingSettings has been fetched for the current restaurant. Guards the
  // POS-page save from overwriting real billing config with the empty default (data-loss guard).
  const [billingSettingsLoaded, setBillingSettingsLoaded] = useState(false);
  // billingSettings exactly as last loaded from / saved to the server — saves send only the keys
  // changed against it (the server deep-merges), so a stale tab can't revert changes made elsewhere.
  const billingBaseRef = useRef(null);
  // Save only what changed. Returns the server's merged settings (or null when nothing changed).
  const saveBillingChanges = async () => {
    const base = billingBaseRef.current;
    if (!base) throw new Error('Billing settings are not loaded yet — please reload and try again.');
    const changes = settingsPatch(base, billingSettings);
    if (!changes) return null;
    // Apply the changes onto a FRESH server copy and send the FULL object — keeps changes saved
    // elsewhere since the page loaded, and works on old backends (local-server hubs) whose PUT
    // rebuilds the settings from the body with defaults, as well as on new ones (deep-merge).
    const freshRes = await apiClient.getBillingSettings(selectedRestaurant.id);
    if (!freshRes?.settings || typeof freshRes.settings !== 'object') throw new Error('Could not read the latest billing settings');
    const merged = applySettingsPatch(freshRes.settings, changes.patch, billingSettings);
    const result = await apiClient.updateBillingSettings(selectedRestaurant.id, merged);
    const saved = (result?.settings && typeof result.settings === 'object') ? result.settings : merged;
    billingBaseRef.current = saved;
    setBillingSettings(saved);
    return saved;
  };

  // Load billingSettings on BOTH the Billing tab and the Features tab — the Features tab renders
  // the "Allow Price Edit"/"Allow Custom Items" role restrictions which live in billingSettings,
  // so it must have the real values loaded before its Save can persist them.
  useEffect(() => {
    if ((activeTab === 'billing-settings' || activeTab === 'features') && selectedRestaurant?.id) {
      setBillingLoading(true);
      setBillingSettingsLoaded(false);
      billingBaseRef.current = null;
      (async () => {
        try {
          const data = await apiClient.getBillingSettings(selectedRestaurant.id);
          if (data.settings) {
            billingBaseRef.current = data.settings;
            setBillingSettings(data.settings);
            setBillingSettingsLoaded(true);
          }
        } catch (err) {
          console.error('Failed to load billing settings:', err);
        } finally {
          setBillingLoading(false);
        }
      })();
    }
  }, [activeTab, selectedRestaurant?.id]);

  // App-download tab: fetch the latest published Android APK version + versioned URL
  // from the GitHub release, so the page shows the version and the downloaded file
  // carries it (e.g. DineOpen-Waiter-2.98.15.apk). Falls back to the stable link.
  const handleSaveBillingSettings = async () => {
    if (!selectedRestaurant?.id) return;
    setBillingSaving(true);
    setBillingMessage({ type: '', text: '' });
    try {
      const saved = await saveBillingChanges();
      if (!saved) {
        setBillingMessage({ type: 'success', text: 'No changes to save' });
        return;
      }
      const updated = { ...selectedRestaurant, billingSettings: saved };
      localStorage.setItem('selectedRestaurant', JSON.stringify(updated));
      setSelectedRestaurant(updated);
      setBillingMessage({ type: 'success', text: 'Billing settings saved successfully!' });
    } catch (err) {
      setBillingMessage({ type: 'error', text: err.message || 'Failed to save billing settings' });
    } finally {
      setBillingSaving(false);
    }
  };

  const updateBillingSetting = (key, value) => {
    setBillingSettings(prev => ({ ...prev, [key]: value }));
    setBillingMessage({ type: '', text: '' });
  };

  const handleSaveDashboardSettings = async () => {
    if (!selectedRestaurant) return;
    setPosSettingsSaving(true);
    try {
      // Only what was changed on this page: sending the whole object put back anything changed
      // since the page was opened (Staff Access rules saved elsewhere, another device).
      const changes = settingsPatch(posSettingsBaseRef.current, posSettings);
      const saveRes = await apiClient.updateRestaurant(selectedRestaurant.id, {
        businessType,
        ...(changes ? { posSettings: changes.topLevel, posSettingsPatch: changes.patch } : {}),
      });
      // The server's merged copy (includes changes made elsewhere); older servers don't return it.
      const savedPos = saveRes?.posSettings || (changes ? { ...(selectedRestaurant.posSettings || {}), ...posSettingsBaseRef.current, ...changes.topLevel } : posSettingsBaseRef.current);
      posSettingsBaseRef.current = savedPos;
      const mergedPos = { hideSearchBar: true, ...savedPos };
      setPosSettings(mergedPos);
      // Also persist billingSettings. The "Allow Price Edit" / "Allow Custom Items" role
      // restrictions (priceEditRoles / customItemRoles) live in billingSettings but are shown
      // on THIS page, so the "Save all POS settings" button must save them too — otherwise the
      // restriction silently reverts to default (all roles) on reload. Mirrors handleSaveBillingSettings.
      // Only persist when billingSettings has actually been loaded — otherwise it's the empty
      // default and saving it would wipe real billing config (service charge, tips, etc.).
      let savedBillingSettings = selectedRestaurant.billingSettings;
      if (billingSettingsLoaded) {
        try {
          const bsSaved = await saveBillingChanges();
          savedBillingSettings = bsSaved || billingBaseRef.current || savedBillingSettings;
        } catch (bsErr) {
          console.error('Failed to save billingSettings from POS page:', bsErr);
        }
      }
      // Sync cash drawer settings to Electron local settings
      if (window.electronAPI?.setPrinterConfig) {
        window.electronAPI.setPrinterConfig({
          cashDrawerMode: mergedPos.cashDrawerMode || 'printer',
          cashDrawerPort: mergedPos.cashDrawerPort || null,
        }).catch(() => {});
      }
      const updated = { ...selectedRestaurant, posSettings: savedPos, businessType, ...(billingSettingsLoaded ? { billingSettings: savedBillingSettings } : {}) };
      localStorage.setItem('selectedRestaurant', JSON.stringify(updated));
      apiClient.setWeekStartsOn(savedPos?.weekStartsOn || null); // weekly views follow at once
      setSelectedRestaurant(updated);
      // Notify other pages (dashboard, layout) about the settings change
      window.dispatchEvent(new CustomEvent('restaurantChanged', { detail: { restaurantId: updated.id, restaurant: updated } }));
      setPosSettingsSaving(false);
    } catch (err) {
      console.error('Failed to save posSettings:', err);
      setPosSettingsSaving(false);
    }
  };

  const navGroups = [
    { label: 'SETTINGS', items: [
      { id: 'settings', label: 'General', icon: FaUserCog },
      { id: 'tax', label: 'Tax & Identity', icon: FaPercentage },
      { id: 'pricing', label: 'Pricing Rules', icon: FaSlidersH },
      { id: 'payments', label: 'Payment Settings', icon: FaCreditCard },
      { id: 'billing-settings', label: 'Billing', icon: FaFileInvoice },
      { id: 'currency', label: 'Currency', icon: FaMoneyBillWave },
      { id: 'print', label: 'Print Settings', icon: FaPrint },
      { id: 'features', label: 'Features', icon: FaToggleOn },
      { id: 'waiter-app', label: 'Waiter App', icon: FaMobileAlt },
      { id: 'offline-data', label: 'Offline Data', icon: FaDatabase },
      ...(typeof window !== 'undefined' && window.electronAPI ? [{ id: 'terminals', label: 'Terminals & LAN', icon: FaNetworkWired }] : []),
      { id: 'app-download', label: 'App Download', icon: FaDownload },
    ]},
    { label: 'MANAGE', items: [
      { id: 'restaurants', label: 'Restaurants', icon: FaStore },
      { id: 'staff', label: 'Staff', icon: FaUsers },
      { id: 'staff-access', label: 'Staff Access', icon: FaUsers },
      // Roles: only for restaurants switched to roles, and only the owner / co-owner
      ...((selectedRestaurant?.rolesV2 === true || selectedRestaurant?.rolesV2Allowed === true) && (currentUserRole === 'owner' || currentUserRole === 'admin') ? [{ id: 'roles', label: 'Roles', icon: FaUsers }] : []),
    ]},
    { label: 'OPERATIONS', items: [
      { id: 'order-management', label: 'Order Management', icon: FaReceipt },
      { id: 'offers', label: 'Offers & Discounts', icon: FaTag },
      { id: 'loyalty', label: 'Loyalty Program', icon: FaStar },
      { id: 'feedback-settings', label: 'Feedback Forms', icon: FaCommentDots },
      // Event calendar settings — owner / admin (co-owner) / manager only
      ...(['owner', 'admin', 'co-owner', 'manager'].includes(String(currentUserRole || '').toLowerCase()) ? [{ id: 'calendar', label: t('eventCalendar.settings.tab'), icon: FaCalendarAlt }] : []),
    ]},
    { label: 'INTEGRATIONS', items: [
      { id: 'google-reviews', label: 'Google Reviews', icon: FaGoogle },
      { id: 'whatsapp', label: 'WhatsApp', icon: FaPhone },
      { id: 'whatsapp-ordering', label: 'WhatsApp Ordering', icon: FaWhatsapp },
      { id: 'ecr-terminal', label: 'ECR Terminal', icon: FaCashRegister },
      { id: 'd365', label: 'Dynamics 365', icon: FaMicrosoft },
    ]},
  ];
  // Filter admin tabs based on user's pageAccess.admin sub-permissions
  const filteredNavGroups = (() => {
    if (currentUserRole === 'owner' || currentUserRole === 'admin') return navGroups; // Owners and admin co-owners see all tabs
    try {
      const cached = typeof window !== 'undefined' && localStorage.getItem('navPageAccess');
      if (!cached) return navGroups;
      const pa = JSON.parse(cached);
      const adminPerms = resolveFeaturePermissions(pa, 'admin');
      return navGroups.map(group => ({
        ...group,
        items: group.items.filter(item => {
          const permKey = ADMIN_TAB_ID_TO_KEY[item.id];
          return permKey ? !!adminPerms[permKey] : true;
        })
      })).filter(group => group.items.length > 0);
    } catch { return navGroups; }
  })();

  // Auto-select first permitted tab if current tab is not in filtered list
  const allFilteredItems = filteredNavGroups.flatMap(g => g.items);
  useEffect(() => {
    // The Roles tab appears only once the restaurant has loaded — don't bounce a ?tab=roles link before that.
    if (activeTab === 'roles' && !selectedRestaurant) return;
    if (allFilteredItems.length > 0 && !allFilteredItems.find(i => i.id === activeTab)) {
      setActiveTab(allFilteredItems[0].id);
    }
  }, [activeTab, allFilteredItems.length]);

  const activeNavItem = filteredNavGroups.flatMap(function(g) { return g.items; }).find(function(i) { return i.id === activeTab; });

  // Sync activeTab to URL so refresh preserves the selected tab
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const url = new URL(window.location);
      if (url.searchParams.get('tab') !== activeTab) {
        url.searchParams.set('tab', activeTab);
        window.history.replaceState({}, '', url);
      }
    }
  }, [activeTab]);

  // Sync current language and posSettings when opening Settings tab
  useEffect(() => {
    if (activeTab === 'settings' && typeof window !== 'undefined') {
      setCurrentLang(getCurrentLanguage());
      try {
        const saved = localStorage.getItem('selectedRestaurant');
        if (saved) {
          const r = JSON.parse(saved);
          loadPosSettingsFrom(r.posSettings);
          setBusinessType(r.businessType || 'restaurant');
        }
      } catch {}
    }
  }, [activeTab]);

  // Sync order management setting from selected restaurant when tab or restaurant changes
  useEffect(() => {
    if (activeTab === 'order-management' && selectedRestaurant) {
      setOrderManagementSeqEnabled(!!(selectedRestaurant.orderSettings && selectedRestaurant.orderSettings.sequentialOrderIdEnabled));
      setNotifyOwnerOnCancelWA(!!(selectedRestaurant.orderSettings?.notifyOwnerOnCancelWhatsApp));
    }
    // Load permitted users for edit completed orders
    if (activeTab === 'order-management') {
      apiClient.getUsersWithEditPermission().then(res => {
        setEditCompletedPermittedUsers(res.users || []);
      }).catch(() => {});
    }
  }, [activeTab, selectedRestaurant]);

  // Hide staff detail when leaving Staff tab so it doesn’t show on Order Management / other tabs
  useEffect(() => {
    if (activeTab !== 'staff' && selectedStaff) {
      setEditingStaff(false);
      setSelectedStaff(null);
    }
  }, [activeTab, selectedStaff]);

  // Client-side hydration and mobile detection
  useEffect(() => {
    setIsClient(true);
    // Electron is always a desktop POS terminal — never use mobile layout
    if (typeof window !== 'undefined' && window.electronAPI) {
      setIsMobile(false);
      return;
    }
    const checkMobile = () => {
      setIsMobile(window.innerWidth <= 768);
    };

    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  // Check authorization
  useEffect(() => {
    const checkAuth = () => {
      try {
        console.log('Admin page: Checking authorization...');
        const userData = localStorage.getItem('user');
        const authToken = localStorage.getItem('authToken');
        
        console.log('Admin page: User data exists:', !!userData);
        console.log('Admin page: Auth token exists:', !!authToken);
        
        if (!userData || !authToken) {
          // Skip redirect in mobile embed (WebView) — let the native app handle auth
          if (typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) return;
          console.log('Admin page: No user data or token, redirecting to login');
          router.push('/login');
          return;
        }

        const user = JSON.parse(userData);
        console.log('Admin page: User role:', user.role);
        
        setCurrentUserRole(user.role || 'owner');
        
        // Allow owners, admin roles, and staff with any admin tab permission
        const hasAdminPageAccess = ['owner', 'admin'].includes(user.role) || (() => {
          const pa = getEffectivePageAccess(user)?.admin; // latest permissions, else login copy
          if (typeof pa === 'object' && pa !== null) return Object.values(pa).some(Boolean);
          return !!pa;
        })();
        if (user.role && !hasAdminPageAccess) {
          // Skip redirect in mobile embed (WebView) — app controls access
          if (typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) {
            // Allow through in mobile embed
          } else {
            console.log('Admin page: User does not have admin access, redirecting to home');
            router.push('/');
            return;
          }
        }

        console.log('Admin page: Authorization successful');
        setAuthorized(true);
      } catch (error) {
        console.error('Admin page: Auth check error:', error);
        if (typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) return;
        router.push('/login');
      }
    };

    checkAuth();
  }, [router]);

  // Fetch restaurants data from API
  useEffect(() => {
    const fetchRestaurants = async () => {
      if (!authorized) return;
      
      try {
        setLoading(true);
        const response = await apiClient.getRestaurants();
        setRestaurants(response.restaurants || []);
        
        // Set selected restaurant: localStorage > BE default > first
        if (response.restaurants && response.restaurants.length > 0) {
          var savedId = localStorage.getItem('selectedRestaurantId');
          var defaultId = response.defaultRestaurantId;
          var restaurant = (savedId ? response.restaurants.find(function(r) { return r.id === savedId; }) : null) ||
                          (defaultId ? response.restaurants.find(function(r) { return r.id === defaultId; }) : null) ||
                          response.restaurants[0];
          setSelectedRestaurant(restaurant);
          loadPosSettingsFrom(restaurant.posSettings);
          setBusinessType(restaurant.businessType || 'restaurant');
          setBookingSettings(restaurant.bookingSettings || { enableCatering: true, enableAdvanceOrder: true, enableVenueBooking: true });
          // Always sync localStorage with resolved restaurant
          localStorage.setItem('selectedRestaurantId', restaurant.id);
          localStorage.setItem('selectedRestaurant', JSON.stringify(restaurant));
        }
      } catch (error) {
        console.error('Error fetching restaurants:', error);
        // Don't redirect on API failure - just show empty state or allow user to add restaurants
        setRestaurants([]);
        setSelectedRestaurant(null);
      } finally {
        setLoading(false);
      }
    };

    fetchRestaurants();
  }, [authorized]);

  // Listen for restaurant changes from navigation dropdown
  useEffect(() => {
    const handleRestaurantChange = (event) => {
      console.log('🏪 Admin page: Restaurant changed', event.detail);
      const { restaurant } = event.detail || {};
      if (restaurant) {
        setSelectedRestaurant(restaurant);
        loadPosSettingsFrom(restaurant.posSettings);
        setBusinessType(restaurant.businessType || 'restaurant');
        setBookingSettings(restaurant.bookingSettings || { enableCatering: true, enableAdvanceOrder: true, enableVenueBooking: true });
      }
    };

    window.addEventListener('restaurantChanged', handleRestaurantChange);

    return () => {
      window.removeEventListener('restaurantChanged', handleRestaurantChange);
    };
  }, []);

  // Delete staff member
  const deleteStaff = (staffId, staffName) => {
    setAdminConfirm({
      open: true,
      title: 'Delete Staff Member',
      message: `Are you sure you want to delete ${staffName}? This action cannot be undone.`,
      onConfirm: async () => {
        setAdminConfirm(prev => ({ ...prev, open: false }));
        try {
          await apiClient.deleteStaff(staffId);
          setStaff(prevStaff => prevStaff.filter(member => member.id !== staffId));
          showSuccess(`${staffName} has been deleted successfully`);
        } catch (error) {
          console.error('Error deleting staff:', error);
          showError(`Failed to delete ${staffName}: ${error.message || 'Unknown error'}`);
        }
      }
    });
  };

  // Fetch credentials for a specific staff member (admin-set temp password only; if user changed from app, we don't get password)
  const fetchStaffCredentials = async (staffId) => {
    try {
      const response = await apiClient.getStaffCredentials(staffId);
      // Only show password when it's admin-set (temporary). When user changed from app, hasTemporaryPassword is false and we don't get temporaryPassword.
      setStaff(prevStaff => prevStaff.map(member =>
        member.id === staffId
          ? {
              ...member,
              loginId: response.loginId ?? member.loginId,
              tempPassword: response.temporaryPassword ?? null,
              hasTemporaryPassword: response.hasTemporaryPassword ?? false,
              credentialsMessage: response.message,
              credentialsLoaded: true,
              passwordChangedByUser: !response.hasTemporaryPassword && !response.temporaryPassword
            }
          : member
      ));
      return response;
    } catch (error) {
      console.error('Error fetching staff credentials:', error);
      return null;
    }
  };

  // Fetch staff data when restaurant is selected
  useEffect(() => {
    const fetchStaff = async () => {
      if (!authorized || !selectedRestaurant) return;
      
      try {
        setLoading(true);
        const response = await apiClient.getStaff(selectedRestaurant.id);
        setStaff(response.staff || []);
        // Roles added under Shifts → Settings → Roles are offered in the staff role picker too.
        apiClient.getShiftSettings?.(selectedRestaurant.id)
          .then(r => setShiftExtraRoles(Array.isArray(r?.settings?.extraRoles) ? r.settings.extraRoles : []))
          .catch(() => {});
      } catch (error) {
        console.error('Error fetching staff:', error);
        // Don't redirect on API failure - just show empty state
        setStaff([]);
      } finally {
        setLoading(false);
      }
    };

    fetchStaff();
  }, [authorized, selectedRestaurant]);

  // Fetch menu data when restaurant is selected and menu tab is active
  useEffect(() => {
    const fetchMenu = async () => {
      if (!authorized || !selectedRestaurant || activeTab !== 'menu') return;
      
      try {
        setLoading(true);
        const response = await apiClient.getMenu(selectedRestaurant.id);
        setMenuItems(response.menuItems || []);
      } catch (error) {
        console.error('Error fetching menu:', error);
        // Don't redirect on API failure - just show empty state
        setMenuItems([]);
      } finally {
        setLoading(false);
      }
    };

    fetchMenu();
  }, [authorized, selectedRestaurant, activeTab]);

  const getRoleInfo = (role) => {
    const roleMap = {
      owner: {
        label: 'Owner',
        icon: FaCrown,
        color: '#dc2626',
        bg: '#fee2e2'
      },
      admin: {
        label: 'Admin',
        icon: FaUserShield,
        color: '#7c3aed',
        bg: '#e9d5ff'
      },
      manager: {
        label: 'Manager',
        icon: FaUserCog,
        color: '#059669',
        bg: '#d1fae5'
      },
      employee: {
        label: 'Employee',
        icon: FaUsers,
        color: '#3b82f6',
        bg: '#dbeafe'
      },
      captain: {
        label: 'Captain',
        icon: FaUserShield,
        color: '#7e22ce',
        bg: '#f3e8ff'
      },
      waiter: {
        label: 'Waiter',
        icon: FaUtensils,
        color: '#f59e0b',
        bg: '#fef3c7'
      },
      cashier: {
        label: 'Cashier',
        icon: FaUserCheck,
        color: '#8b5cf6',
        bg: '#f3e8ff'
      },
      chef: {
        label: 'Chef',
        icon: FaUtensils,
        color: '#ef4444',
        bg: '#fecaca'
      },
      cook: {
        label: 'Cook',
        icon: FaUtensils,
        color: '#f97316',
        bg: '#fed7aa'
      },
      supervisor: {
        label: 'Supervisor',
        icon: FaUserShield,
        color: '#10b981',
        bg: '#dcfce7'
      }
    };
    
    // Handle custom roles or roles not in the predefined map
    return roleMap[role] || {
      label: role ? role.charAt(0).toUpperCase() + role.slice(1) : 'Staff',
      icon: FaUsers,
      color: '#6b7280',
      bg: '#f3f4f6'
    };
  };

  const getStatusInfo = (status) => {
    const statusMap = {
      active: {
        label: 'Active',
        color: '#10b981',
        bg: '#dcfce7',
        icon: FaUserCheck
      },
      inactive: {
        label: 'Inactive',
        color: '#6b7280',
        bg: '#f3f4f6',
        icon: FaUserTimes
      },
      suspended: {
        label: 'Suspended',
        color: '#ef4444',
        bg: '#fee2e2',
        icon: FaUserTimes
      }
    };
    return statusMap[status] || statusMap.active;
  };

  const handleAddRestaurant = async (e) => {
    e.preventDefault();
    try {
      setLoading(true);
      
      // Clean up fields
      const cleaned = {};
      Object.entries(newRestaurant).forEach(([key, value]) => {
        if (key === 'cuisine') {
          const arr = typeof value === 'string'
            ? value.split(',').map(c => c.trim()).filter(Boolean) : (Array.isArray(value) ? value : []);
          if (arr.length > 0) cleaned.cuisine = arr;
        } else if (key === 'staffCount' || key === 'seatingCapacity') {
          if (value !== '' && value !== null && value !== undefined) cleaned[key] = Number(value);
        } else if (value !== '' && value !== null && value !== undefined) {
          cleaned[key] = value;
        }
      });
      const response = await apiClient.createRestaurant(cleaned);
      const newRestId = response.restaurant?.id;

      // Seed demo menu so it's ready when user switches to this restaurant
      if (newRestId) {
        try {
          await apiClient.seedDefaultMenu(newRestId, 'IN');
        } catch (e) {
          console.warn('Demo menu seed failed:', e);
        }
      }

      // Add the new restaurant to the local state
      setRestaurants([...restaurants, response.restaurant]);

      setNewRestaurant({
        name: '', description: '', address: '', city: '',
        phone: '', email: '', cuisine: '', businessType: 'restaurant',
        legalBusinessName: '', gstin: '', staffCount: '', seatingCapacity: ''
      });
      setShowAddRestaurantModal(false);

      showSuccess('Restaurant added successfully!');
    } catch (error) {
      console.error('Error adding restaurant:', error);
      showError(`Failed to add restaurant: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleEditRestaurant = async (e) => {
    e.preventDefault();
    try {
      setEditLoading(true);
      const { id, ...fields } = editRestaurant;
      // Clean up fields - convert cuisine string to array, remove empty strings
      const cleaned = {};
      Object.entries(fields).forEach(([key, value]) => {
        if (key === 'cuisine') {
          cleaned.cuisine = typeof value === 'string'
            ? value.split(',').map(c => c.trim()).filter(Boolean)
            : (Array.isArray(value) ? value : []);
        } else if (key === 'staffCount' || key === 'seatingCapacity') {
          if (value !== '' && value !== null && value !== undefined) cleaned[key] = Number(value);
        } else if (value !== '' && value !== null && value !== undefined) {
          cleaned[key] = value;
        }
      });

      const response = await apiClient.updateRestaurant(id, cleaned);

      // Update local restaurants state
      setRestaurants(prev => prev.map(r => r.id === id ? { ...r, ...cleaned } : r));

      // Update localStorage if this is the currently selected restaurant
      try {
        const stored = JSON.parse(localStorage.getItem('selectedRestaurant') || '{}');
        if (stored.id === id) {
          localStorage.setItem('selectedRestaurant', JSON.stringify({ ...stored, ...cleaned }));
          window.dispatchEvent(new Event('restaurantChanged'));
        }
      } catch (e) {}

      setShowEditRestaurantModal(false);
      showSuccess('Restaurant updated successfully!');
    } catch (error) {
      console.error('Error updating restaurant:', error);
      showError(`Failed to update restaurant: ${error.message}`);
    } finally {
      setEditLoading(false);
    }
  };

  // Generate unique credentials for new staff
  const generateCredentials = () => {
    // Generate unique user ID: RES001, RES002, etc.
    const existingIds = staff.map(member => member.loginId).filter(Boolean);
    let counter = 1;
    let userId;
    do {
      userId = `${selectedRestaurant?.name?.substring(0, 3).toUpperCase() || 'RES'}${counter.toString().padStart(3, '0')}`;
      counter++;
    } while (existingIds.includes(userId));
    
    // Generate random 6-character alphanumeric password
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let password = '';
    for (let i = 0; i < 6; i++) {
      password += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    
    return { userId, password };
  };

  const handleAddStaff = async (e) => {
    e.preventDefault();
    if (!selectedRestaurant) {
      showWarning('Please select a restaurant first');
      return;
    }

    // Validate role permissions
    if (currentUserRole !== 'owner' && newStaff.role === 'admin') {
      showWarning('Only owners can create admin roles');
      return;
    }

    try {
      setLoading(true);
      
      const { additionalRestaurantIds, ...staffFields } = newStaff;
      const staffData = {
        ...staffFields,
        restaurantId: selectedRestaurant.id,
        pageAccess: newStaff.pageAccess
      };

      const response = await apiClient.addStaff(selectedRestaurant.id, staffData);
      // Roles on: the new person gets exactly their role's permissions (the picker is not used).
      if (selectedRestaurant?.rolesV2 === true && response?.staff?.id && staffData.role && staffData.role !== 'admin') {
        try { await apiClient.saveStaffRoleAccess(selectedRestaurant.id, response.staff.id, staffData.role, {}); }
        catch (err) { console.warn('Could not apply role to new staff:', err.message); }
      }

      // Assign additional restaurants if selected
      if (additionalRestaurantIds && additionalRestaurantIds.length > 0) {
        for (const rId of additionalRestaurantIds) {
          try {
            await apiClient.assignStaffRestaurant(response.staff.id, rId);
          } catch (err) {
            console.error('Failed to assign restaurant:', rId, err);
          }
        }
      }

      // Add the new staff member with credentials to local state
      const newStaffMember = {
        ...response.staff,
        loginId: response.credentials.loginId,
        username: response.credentials.username || null,
        tempPassword: response.credentials.password, // Store temporarily for display
        terminalPin: response.credentials.terminalPin || null, // one-time PIN display
        pinEnabled: true,
        restaurantCount: 1 + (additionalRestaurantIds?.length || 0)
      };
      setStaff([...staff, newStaffMember]);

      setNewStaff({
        name: '',
        phone: '',
        email: '',
        address: '',
        gender: '',
        username: '',
        role: 'employee',
        startDate: new Date().toISOString().split('T')[0],
        additionalRestaurantIds: [],
        extraRoles: [],
        pageAccess: {
          dashboard: true,
          history: true,
          tables: true,
          menu: true,
          analytics: false,
          inventory: false,
          kot: false,
          admin: false,
          invoice: false,
          customers: false,
          offers: false
        }
      });
      setShowAddStaffModal(false);

      const credLines = ['User ID: ' + response.credentials.loginId];
      if (response.credentials.username) credLines.push('Username: ' + response.credentials.username);
      credLines.push('Password: ' + response.credentials.password);
      if (response.credentials.terminalPin) credLines.push('Terminal PIN: ' + response.credentials.terminalPin);
      showSuccess(`Staff added! Credentials: ${credLines.join(' | ')}. Save these securely.`, 15000);
    } catch (error) {
      console.error('Error adding staff:', error);
      showError(`Failed to add staff member: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const toggleStaffStatus = async (staffId) => {
    try {
      const member = staff.find(m => m.id === staffId);
      if (!member) return;
      
      const newStatus = member.status === 'active' ? 'inactive' : 'active';
      
      await apiClient.updateStaff(staffId, { status: newStatus });
      
      setStaff(staff.map(member => {
        if (member.id === staffId) {
          return { ...member, status: newStatus };
        }
        return member;
      }));
      
      showSuccess(`Staff member ${newStatus === 'active' ? 'activated' : 'deactivated'} successfully!`);
    } catch (error) {
      console.error('Error updating staff status:', error);
      showError(`Failed to update staff status: ${error.message}`);
    }
  };

  // Viewing a captain shows their assigned floors by name → make sure floors are loaded.
  useEffect(() => {
    if (selectedStaff?.role !== 'captain' || !selectedRestaurant?.id || floors.length > 0) return;
    apiClient.getFloors(selectedRestaurant.id).then(res => {
      setFloors(res?.floors || (Array.isArray(res) ? res : []));
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedStaff?.id, selectedStaff?.role, selectedRestaurant?.id]);

  const handleEditStaff = () => {
    if (!selectedStaff) return;
    setEditStaffForm({
      name: selectedStaff.name || '',
      phone: selectedStaff.phone || '',
      email: selectedStaff.email || '',
      gender: selectedStaff.gender || '',
      role: selectedStaff.role || 'employee',
      isDeliveryPartner: selectedStaff.isDeliveryPartner || false,
      assignedFloorIds: selectedStaff.assignedFloorIds || [],
      assignedWaiterIds: selectedStaff.assignedWaiterIds || [],
      extraRoles: Array.isArray(selectedStaff.extraRoles) ? selectedStaff.extraRoles : [],
      kitchenDisplay: selectedStaff.kitchenDisplay || null,
      pageAccess: withDefaultOnAccess(JSON.parse(JSON.stringify(selectedStaff.pageAccess || ROLE_DEFAULT_PAGE_ACCESS[selectedStaff.role] || ROLE_DEFAULT_PAGE_ACCESS.employee))),
    });
    setEditingStaff(true);
    // Ensure floors are loaded for captain assignment UI
    if ((selectedStaff.role === 'captain' || !floors || floors.length === 0) && selectedRestaurant?.id) {
      apiClient.getFloors(selectedRestaurant.id).then(res => {
        setFloors(res?.floors || (Array.isArray(res) ? res : []));
      }).catch(() => {});
    }
  };

  const handleSaveStaffEdit = async () => {
    if (!selectedStaff) return;
    const { name, phone, email, role } = editStaffForm;
    if (!name.trim()) { showWarning('Name is required'); return; }
    // Kitchen display and food court stall owner logins have no phone.
    if (!phone.trim() && role !== 'kitchen_display' && String(role || '').toLowerCase() !== 'stall_owner') { showWarning('Phone is required'); return; }

    // Only owner can assign admin role
    if (role === 'admin' && currentUserRole !== 'owner') {
      showWarning('Only owners can assign admin role.');
      return;
    }
    // Cannot assign owner role
    if (role === 'owner') {
      showWarning('Cannot assign owner role to staff.');
      return;
    }

    setEditStaffSaving(true);
    try {
      const updateData = { name: name.trim(), phone: phone.trim(), role, gender: editStaffForm.gender || null };
      if (email.trim()) updateData.email = email.trim();
      else updateData.email = '';

      // Always send pageAccess (user may have customized it)
      updateData.pageAccess = editStaffForm.pageAccess;
      updateData.isDeliveryPartner = !!editStaffForm.isDeliveryPartner;
      updateData.extraRoles = (editStaffForm.extraRoles || []).filter(r => String(r).toLowerCase() !== String(role).toLowerCase());

      // Kitchen screen login settings (start/ready allowed, station)
      if (role === 'kitchen_display') updateData.kitchenDisplay = editStaffForm.kitchenDisplay || {};

      // Captain-specific fields
      if (role === 'captain') {
        updateData.assignedFloorIds = editStaffForm.assignedFloorIds || [];
        updateData.assignedWaiterIds = editStaffForm.assignedWaiterIds || [];
      }

      await apiClient.updateStaff(selectedStaff.id, updateData);

      // Update local state
      const updatedMember = { ...selectedStaff, ...updateData };
      setStaff(prev => prev.map(m => m.id === selectedStaff.id ? updatedMember : m));
      setSelectedStaff(updatedMember);
      setEditingStaff(false);
      showSuccess('Staff details updated successfully!');
    } catch (error) {
      console.error('Error updating staff:', error);
      showError(`Failed to update staff: ${error.message}`);
    } finally {
      setEditStaffSaving(false);
    }
  };

  // Fetch staff restaurants when selectedStaff changes
  useEffect(() => {
    if (selectedStaff && (currentUserRole === 'owner' || currentUserRole === 'admin')) {
      setLoadingStaffRestaurants(true);
      apiClient.getStaffRestaurants(selectedStaff.id)
        .then(res => setStaffRestaurants(res.restaurants || []))
        .catch(() => setStaffRestaurants([]))
        .finally(() => setLoadingStaffRestaurants(false));
    } else {
      setStaffRestaurants([]);
    }
  }, [selectedStaff?.id]);

  const handleAddStaffRestaurant = async (restaurantId) => {
    if (!selectedStaff) return;
    try {
      await apiClient.assignStaffRestaurant(selectedStaff.id, restaurantId);
      const res = await apiClient.getStaffRestaurants(selectedStaff.id);
      setStaffRestaurants(res.restaurants || []);
      // Update restaurantCount in staff list
      const newCount = (res.restaurants || []).length;
      setStaff(prev => prev.map(m => m.id === selectedStaff.id ? { ...m, restaurantCount: newCount } : m));
      showSuccess('Restaurant access added');
    } catch (error) {
      showError(error.message || 'Failed to add restaurant access');
    }
  };

  const handleRemoveStaffRestaurant = async (restaurantId) => {
    if (!selectedStaff) return;
    try {
      await apiClient.removeStaffRestaurant(selectedStaff.id, restaurantId);
      const res = await apiClient.getStaffRestaurants(selectedStaff.id);
      setStaffRestaurants(res.restaurants || []);
      const newCount = (res.restaurants || []).length;
      setStaff(prev => prev.map(m => m.id === selectedStaff.id ? { ...m, restaurantCount: newCount } : m));
      showSuccess('Restaurant access removed');
    } catch (error) {
      showError(error.message || 'Failed to remove restaurant access');
    }
  };

  const loadSubRestaurants = async () => {
    if (!selectedRestaurant) return;
    setLoadingSubRestaurants(true);
    try {
      const res = await apiClient.getSubRestaurants(selectedRestaurant.id);
      setSubRestaurants(res.subRestaurants || []);
    } catch (err) {
      console.error('Error loading sub-restaurants:', err);
      setSubRestaurants([]);
    } finally {
      setLoadingSubRestaurants(false);
    }
  };

  const handleCreateSubRestaurant = async () => {
    if (!selectedRestaurant || !subRestaurantForm.name.trim()) {
      showWarning('Name is required');
      return;
    }
    try {
      await apiClient.createSubRestaurant(selectedRestaurant.id, subRestaurantForm);
      showSuccess('Sub-restaurant created!');
      setShowAddSubRestaurantModal(false);
      setSubRestaurantForm({ name: '', description: '', menuMode: 'shared', tableMode: 'shared', assignedSections: [], assignedFloorIds: [] });
      loadSubRestaurants();
    } catch (err) {
      showError(err.message || 'Failed to create sub-restaurant');
    }
  };

  const handleUpdateSubRestaurant = async () => {
    if (!selectedRestaurant || !editingSubRestaurant) return;
    try {
      await apiClient.updateSubRestaurant(selectedRestaurant.id, editingSubRestaurant.id, subRestaurantForm);
      showSuccess('Sub-restaurant updated!');
      setEditingSubRestaurant(null);
      setSubRestaurantForm({ name: '', description: '', menuMode: 'shared', tableMode: 'shared', assignedSections: [], assignedFloorIds: [] });
      loadSubRestaurants();
    } catch (err) {
      showError(err.message || 'Failed to update sub-restaurant');
    }
  };

  const handleDeleteSubRestaurant = async (subId) => {
    if (!selectedRestaurant) return;
    try {
      await apiClient.deleteSubRestaurant(selectedRestaurant.id, subId);
      showSuccess('Sub-restaurant deleted');
      loadSubRestaurants();
    } catch (err) {
      showError(err.message || 'Failed to delete sub-restaurant');
    }
  };

  const handleToggleSubRestaurantStatus = async (sub) => {
    if (!selectedRestaurant) return;
    const newStatus = sub.status === 'active' ? 'inactive' : 'active';
    try {
      await apiClient.updateSubRestaurant(selectedRestaurant.id, sub.id, { status: newStatus });
      showSuccess(`Sub-restaurant ${newStatus === 'active' ? 'activated' : 'deactivated'}`);
      loadSubRestaurants();
    } catch (err) {
      showError(err.message || 'Failed to update status');
    }
  };

  useEffect(() => {
    if (activeTab === 'restaurants' && selectedRestaurant) {
      loadSubRestaurants();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedRestaurant?.id]);

  useEffect(() => {
    if (activeTab === 'feedback-settings' && selectedRestaurant) {
      setLoadingFeedbackSettings(true);
      Promise.all([
        apiClient.getFeedbackForms(selectedRestaurant.id).catch(() => ({ forms: [] })),
        apiClient.request(`/api/restaurants/${selectedRestaurant.id}`).catch(() => null),
      ]).then(([formsRes, restRes]) => {
        setFeedbackForms((formsRes.forms || []).filter(f => f.status === 'active'));
        const saved = restRes?.restaurant?.feedbackSettings || restRes?.feedbackSettings || {};
        setFeedbackSettings({ whatsappAutoSend: saved.whatsappAutoSend || false, qrOnBill: saved.qrOnBill || false, defaultFormId: saved.defaultFormId || '' });
      }).finally(() => setLoadingFeedbackSettings(false));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, selectedRestaurant?.id]);

  const handleSaveFeedbackSettings = async () => {
    if (!selectedRestaurant) return;
    setSavingFeedbackSettings(true);
    try {
      await apiClient.request(`/api/restaurants/${selectedRestaurant.id}`, { method: 'PUT', body: JSON.stringify({ feedbackSettings }), headers: { 'Content-Type': 'application/json' } });
      setFeedbackSaveMsg({ type: 'success', text: 'Feedback settings saved' });
    } catch (err) {
      console.error('Error saving feedback settings:', err);
      setFeedbackSaveMsg({ type: 'error', text: 'Failed to save settings' });
    } finally { setSavingFeedbackSettings(false); setTimeout(() => setFeedbackSaveMsg(null), 3000); }
  };

  const filteredRestaurants = restaurants.filter(restaurant =>
    restaurant.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    restaurant.address.toLowerCase().includes(searchTerm.toLowerCase()) ||
    (restaurant.phone && restaurant.phone.includes(searchTerm))
  );

  const filteredStaff = staff.filter(member =>
    (member.name && member.name.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (member.phone && member.phone.includes(searchTerm)) ||
    (member.email && member.email.toLowerCase().includes(searchTerm.toLowerCase())) ||
    (member.role && member.role.toLowerCase().includes(searchTerm.toLowerCase()))
  );
  // Sorted + role/status-filtered copy for the table and card views (persisted per user).
  const staffSortCtl = useStaffSort(filteredStaff);
  const sortedStaff = staffSortCtl.items;

  const formatDateTime = (dateInput) => {
    if (!dateInput) return 'Never';
    
    try {
      let date;
      
      // Handle Firestore timestamp
      if (dateInput.toDate && typeof dateInput.toDate === 'function') {
        date = dateInput.toDate();
      } else if (dateInput._seconds) {
        // Handle Firestore timestamp format
        date = new Date(dateInput._seconds * 1000);
      } else if (dateInput instanceof Date) {
        date = dateInput;
      } else if (typeof dateInput === 'string' || typeof dateInput === 'number') {
        date = new Date(dateInput);
      } else {
        return 'Never';
      }
      
      // Check if date is valid
      if (isNaN(date.getTime())) {
        return 'Never';
      }
      
      return date.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit'
      });
    } catch (error) {
      console.error('Date formatting error:', error);
      return 'Never';
    }
  };

  const formatDate = (dateInput) => {
    if (!dateInput) return 'N/A';
    
    try {
      let date;
      
      // Handle Firestore timestamp
      if (dateInput.toDate && typeof dateInput.toDate === 'function') {
        date = dateInput.toDate();
      } else if (dateInput._seconds) {
        // Handle Firestore timestamp format
        date = new Date(dateInput._seconds * 1000);
      } else if (dateInput instanceof Date) {
        date = dateInput;
      } else if (typeof dateInput === 'string' || typeof dateInput === 'number') {
        date = new Date(dateInput);
      } else {
        return 'N/A';
      }
      
      // Check if date is valid
      if (isNaN(date.getTime())) {
        return 'N/A';
      }
      
      return date.toLocaleDateString('en-IN');
    } catch (error) {
      console.error('Date formatting error:', error);
      return 'N/A';
    }
  };

  const copyToClipboard = async (text, type, memberId) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCredentials(prev => ({
        ...prev,
        [`${memberId}_${type}`]: true
      }));
      setTimeout(() => {
        setCopiedCredentials(prev => ({
          ...prev,
          [`${memberId}_${type}`]: false
        }));
      }, 2000);
    } catch (err) {
      console.error('Failed to copy text: ', err);
    }
  };

  const togglePasswordVisibility = (memberId) => {
    setShowPassword(prev => ({
      ...prev,
      [memberId]: !prev[memberId]
    }));
  };

  const openResetPasswordModal = (member) => {
    setStaffForReset(member);
    setResetPasswordMode('generate');
    setResetNewPassword('');
    setResetConfirmPassword('');
    setResetUsername(member?.username || '');
    setResetResult(null);
    setShowResetTempPassword(false);
    setShowResetTypedPassword(false);
    setShowResetPasswordModal(true);
  };

  const closeResetPasswordModal = () => {
    setShowResetPasswordModal(false);
    setStaffForReset(null);
    setResetResult(null);
    setResetNewPassword('');
    setResetConfirmPassword('');
    setResetUsername('');
    setShowResetTempPassword(false);
    setShowResetTypedPassword(false);
    setResetPasswordMode('generate');
  };

  // ---- Terminal PIN management ----
  const openPinModal = (member) => {
    setPinStaff(member);
    setPinMode('set');
    setPinValue('');
    setPinResult(null);
    setPinBusy(false);
  };
  const closePinModal = () => {
    setPinStaff(null);
    setPinValue('');
    setPinResult(null);
    setPinBusy(false);
  };
  const savePin = async () => {
    if (!pinStaff?.id || pinBusy) return;
    try {
      setPinBusy(true);
      if (pinMode === 'disable') {
        await apiClient.updateStaffPin(pinStaff.id, { enabled: false });
        setStaff(prev => prev.map(m => m.id === pinStaff.id ? { ...m, pinEnabled: false } : m));
        showSuccess(`Terminal PIN disabled for ${pinStaff.name || 'staff'}.`, 6000);
        closePinModal();
        return;
      }
      let pin = pinValue.trim();
      if (pinMode === 'generate') {
        pin = String(Math.floor(1000 + (Date.now() % 9000))); // 4-digit, deterministic-safe
      }
      if (!/^\d{4,8}$/.test(pin)) {
        showError('PIN must be 4 to 8 digits.');
        setPinBusy(false);
        return;
      }
      await apiClient.updateStaffPin(pinStaff.id, { pin, enabled: true });
      setStaff(prev => prev.map(m => m.id === pinStaff.id ? { ...m, pinEnabled: true } : m));
      setPinResult({ pin });
      showSuccess(`Terminal PIN set for ${pinStaff.name || 'staff'}: ${pin}. Share it securely.`, 12000);
    } catch (error) {
      showError(error?.message || 'Could not update PIN.');
    } finally {
      setPinBusy(false);
    }
  };

  // Owner/admin sets THEIR OWN terminal-unlock PIN (they don't appear in the staff list).
  const saveMyTerminalPin = async () => {
    const pin = (myTerminalPin || '').trim();
    if (!/^\d{4,8}$/.test(pin)) { showError('PIN must be 4 to 8 digits.'); return; }
    try {
      setSavingMyPin(true);
      // Server resolves the current user from the JWT — no need for a client-side id.
      await apiClient.updateMyPin({ pin, enabled: true });
      showSuccess('Your terminal-unlock PIN is set. Use it to unlock the POS.', 8000);
      setMyTerminalPin('');
      try { await loadPinStatus(); } catch (_) { /* refresh the "PIN set ✓" indicator */ }
    } catch (error) {
      showError(error?.message || 'Could not set your PIN.');
    } finally {
      setSavingMyPin(false);
    }
  };

  const handleGenerateTempPassword = async () => {
    if (!staffForReset?.id) return;
    try {
      setResetLoading(true);
      setResetResult(null);
      const body = resetUsername.trim() ? { username: resetUsername.trim() } : {};
      const res = await apiClient.resetStaffPassword(staffForReset.id, body);
      setResetResult({ temporaryPassword: res.temporaryPassword, loginId: res.loginId, username: res.username });
      setStaff(prev => prev.map(m => m.id === staffForReset.id ? { ...m, tempPassword: res.temporaryPassword, loginId: res.loginId, username: res.username, hasTemporaryPassword: true, credentialsMessage: res.message } : m));
    } catch (error) {
      showError(error.message || 'Failed to generate temporary password');
    } finally {
      setResetLoading(false);
    }
  };

  const handleSetNewPassword = async () => {
    if (!staffForReset?.id) return;
    if (!resetNewPassword || !resetConfirmPassword) {
      showWarning('Please enter password and confirmation');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      showWarning('Password and confirmation do not match');
      return;
    }
    if (resetNewPassword.length < 6) {
      showWarning('Password must be at least 6 characters');
      return;
    }
    try {
      setResetLoading(true);
      const body = { newPassword: resetNewPassword, confirmPassword: resetConfirmPassword };
      if (resetUsername.trim()) body.username = resetUsername.trim();
      const res = await apiClient.resetStaffPassword(staffForReset.id, body);
      setStaff(prev => prev.map(m => m.id === staffForReset.id ? { ...m, tempPassword: undefined, username: res.username, hasTemporaryPassword: false, credentialsMessage: 'Password set by admin. Staff can log in with the new password.' } : m));
      showSuccess('Password set successfully.');
      closeResetPasswordModal();
    } catch (error) {
      showError(error.message || 'Failed to set password');
    } finally {
      setResetLoading(false);
    }
  };

  // Menu management functions
  const toggleMenuItemAvailability = async (itemId, currentStatus) => {
    try {
      setLoading(true);
      const updatedData = { isAvailable: !currentStatus };
      await apiClient.updateMenuItem(itemId, updatedData, selectedRestaurant?.id);
      setMenuItems(items => items.map(item =>
        item.id === itemId ? { ...item, isAvailable: !currentStatus } : item
      ));
    } catch (error) {
      console.error('Error updating menu item availability:', error);
      showError(`Failed to update item availability: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const deleteMenuItem = (itemId) => {
    setAdminConfirm({
      open: true,
      title: 'Delete Menu Item',
      message: 'Are you sure you want to delete this menu item?',
      onConfirm: async () => {
        setAdminConfirm(prev => ({ ...prev, open: false }));
        try {
          setLoading(true);
          await apiClient.deleteMenuItem(itemId, selectedRestaurant?.id);
          setMenuItems(items => items.filter(item => item.id !== itemId));
        } catch (error) {
          console.error('Error deleting menu item:', error);
          showError(`Failed to delete menu item: ${error.message}`);
        } finally {
          setLoading(false);
        }
      }
    });
  };

  const canManageStaff = (targetRole) => {
    const roleHierarchy = {
      'owner': 4,
      'admin': 3,
      'manager': 2,
      'waiter': 1,
      'cashier': 1,
      'employee': 1,
      'sales': 1
    };
    
    const currentLevel = roleHierarchy[currentUserRole] || 0;
    const targetLevel = roleHierarchy[targetRole] || 1;
    
    // Owners can manage everyone, admins can manage managers and below, etc.
    return currentLevel > targetLevel;
  };

  const getPerformanceStats = (member) => {
    // Different stats based on role
    switch (member.role) {
      case 'waiter':
        return {
          todayLabel: 'Orders Today',
          todayValue: member.ordersToday || 0,
          totalLabel: 'Total Orders',
          totalValue: member.totalOrders || 0
        };
      case 'manager':
        return {
          todayLabel: 'Staff Managed',
          todayValue: member.staffCount || 0,
          totalLabel: 'Total Revenue',
          totalValue: formatCurrency(member.totalRevenue || 0)
        };
      case 'cashier':
        return {
          todayLabel: 'Transactions',
          todayValue: member.transactionsToday || 0,
          totalLabel: 'Total Sales',
          totalValue: formatCurrency(member.totalSales || 0)
        };
      case 'chef':
      case 'cook':
        return {
          todayLabel: 'Dishes Made',
          todayValue: member.dishesToday || 0,
          totalLabel: 'Total Dishes',
          totalValue: member.totalDishes || 0
        };
      default:
        return {
          todayLabel: 'Tasks Today',
          todayValue: member.tasksToday || 0,
          totalLabel: 'Total Tasks',
          totalValue: member.totalTasks || 0
        };
    }
  };

  // Don't render anything until authorization is checked
  if (!authorized) {
    return (
      <div style={{ 
        minHeight: '100vh', 
        backgroundColor: '#f8fafc',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        <div style={{
          textAlign: 'center',
          backgroundColor: 'white',
          padding: '40px',
          borderRadius: '16px',
          boxShadow: '0 4px 12px rgba(0,0,0,0.08)'
        }}>
          <div style={{
            width: '40px',
            height: '40px',
            border: '4px solid #fef2f2',
            borderTop: '1px solid #e5e7eb',
            borderRadius: '50%',
            animation: 'spin 1s linear infinite',
            margin: '0 auto 16px'
          }} />
          <p style={{ color: '#6b7280', margin: 0 }}>Checking permissions...</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f8fafc' }}>
      <AdminNotifications />
      <ConfirmModal open={adminConfirm.open} title={adminConfirm.title} message={adminConfirm.message} onConfirm={adminConfirm.onConfirm} onCancel={() => setAdminConfirm(prev => ({ ...prev, open: false }))} />
      {/* Full-screen saving overlay */}
      {generalSaving && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.4)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 9999,
          backdropFilter: 'blur(2px)'
        }}>
          <div style={{
            backgroundColor: 'white', borderRadius: '16px', padding: '32px 40px',
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px',
            boxShadow: '0 20px 60px rgba(0,0,0,0.15)'
          }}>
            <FaSpinner size={28} color="#ef4444" style={{ animation: 'spin 1s linear infinite' }} />
            <p style={{ margin: 0, fontSize: '15px', fontWeight: 600, color: '#1f2937' }}>Saving settings...</p>
          </div>
        </div>
      )}

      {/* Toast replaced with AdminNotifications */}

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
        @keyframes slideIn { from { opacity: 0; transform: translateX(20px); } to { opacity: 1; transform: translateX(0); } }
      `}</style>


      <div style={{ padding: isClient && isMobile ? '8px' : '24px', boxSizing: 'border-box', overflowX: 'hidden' }}>

        {/* Mobile Header + Dropdown (hidden in mobile embed — each tab opened separately from app) */}
        {isClient && isMobile && !(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) && (
          <div style={{ marginBottom: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px' }}>
              <div style={{
                width: '36px', height: '36px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center'
              }}>
                <FaShieldAlt color="white" size={15} />
              </div>
              <div>
                <h1 style={{ fontSize: '17px', fontWeight: 700, color: '#1f2937', margin: 0 }}>Admin</h1>
                <p style={{ color: '#9ca3af', margin: 0, fontSize: '11px' }}>
                  {restaurants.length} restaurant{restaurants.length !== 1 ? 's' : ''} &middot; {staff.length} staff
                </p>
              </div>
            </div>
            <div style={{ position: 'relative' }}>
              <button onClick={function() { setMobileNavOpen(!mobileNavOpen); }}
                style={{
                  width: '100%', display: 'flex', alignItems: 'center', gap: '10px',
                  padding: '12px 16px', background: 'white', border: '1px solid #e2e8f0',
                  borderRadius: '12px', cursor: 'pointer', fontSize: '14px', fontWeight: 600,
                  color: '#1f2937', boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
                }}
              >
                {activeNavItem && (function() { var AIcon = activeNavItem.icon; return <AIcon size={14} style={{ color: '#ef4444' }} />; })()}
                <span style={{ flex: 1, textAlign: 'left' }}>{activeNavItem ? activeNavItem.label : 'Select'}</span>
                <FaChevronDown size={11} style={{ color: '#9ca3af', transform: mobileNavOpen ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }} />
              </button>
              {mobileNavOpen && typeof document !== 'undefined' && createPortal(
                <div>
                  <div onClick={function() { setMobileNavOpen(false); }} style={{
                    position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9998, background: 'rgba(0,0,0,0.1)'
                  }}></div>
                  <div style={{
                    position: 'fixed', top: '120px', left: '8px', right: '8px', zIndex: 9999,
                    background: 'white', borderRadius: '14px', border: '1px solid #e2e8f0',
                    boxShadow: '0 12px 40px rgba(0,0,0,0.15)', padding: '8px',
                    maxHeight: '60vh', overflowY: 'auto'
                  }}>
                    {filteredNavGroups.map(function(group) {
                      return (
                        <div key={group.label}>
                          <div style={{
                            fontSize: '10px', fontWeight: 700, color: '#9ca3af', letterSpacing: '0.08em',
                            padding: '10px 12px 4px', textTransform: 'uppercase'
                          }}>{group.label}</div>
                          {group.items.map(function(item) {
                            var MItemIcon = item.icon;
                            return (
                              <button key={item.id} onClick={function() { setActiveTab(item.id); setMobileNavOpen(false); }}
                                style={{
                                  width: '100%', display: 'flex', alignItems: 'center', gap: '10px',
                                  padding: '10px 12px', border: 'none', borderRadius: '8px', cursor: 'pointer',
                                  background: activeTab === item.id ? '#fef2f2' : 'transparent',
                                  color: activeTab === item.id ? '#dc2626' : '#374151',
                                  fontWeight: activeTab === item.id ? 600 : 500, fontSize: '13px',
                                  transition: 'all 0.15s', textAlign: 'left'
                                }}
                              >
                                <MItemIcon size={13} style={{ color: activeTab === item.id ? '#ef4444' : '#9ca3af' }} />
                                <span>{item.label}</span>
                              </button>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>,
                document.body
              )}
            </div>
          </div>
        )}

        {/* ===== DESKTOP HEADER + HORIZONTAL TABS ===== */}
        {!(isClient && isMobile) && (
          <div style={{ marginBottom: '24px' }}>
            {/* Top row: title + action button */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                <div style={{
                  width: '42px', height: '42px',
                  background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                  borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: '0 2px 8px rgba(239,68,68,0.2)'
                }}>
                  <FaShieldAlt color="white" size={17} />
                </div>
                <div>
                  <h1 style={{ fontSize: '22px', fontWeight: 700, color: '#1f2937', margin: 0, letterSpacing: '-0.02em' }}>
                    {activeNavItem ? activeNavItem.label : 'Admin'}
                  </h1>
                  <p style={{ color: '#9ca3af', margin: 0, fontSize: '12px' }}>
                    {restaurants.length} restaurant{restaurants.length !== 1 ? 's' : ''} &middot; {staff.length} staff
                  </p>
                </div>
              </div>
              {activeTab === 'restaurants' && (
                <button onClick={function() { setShowAddRestaurantModal(true); }}
                  style={{
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white', padding: '10px 20px', borderRadius: '10px',
                    fontWeight: 600, fontSize: '13px', border: 'none', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', gap: '8px',
                    boxShadow: '0 2px 8px rgba(239,68,68,0.25)'
                  }}
                >
                  <FaPlus size={12} />
                  Add Restaurant
                </button>
              )}
              {activeTab === 'staff' && (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {['owner', 'co-owner', 'admin', 'manager'].includes(String(currentUserRole || '').toLowerCase()) && selectedRestaurant && (
                    <button onClick={function() { setShowStaffActivity(true); }}
                      style={{
                        background: 'linear-gradient(135deg, #16a34a, #15803d)',
                        color: 'white', padding: '10px 20px', borderRadius: '10px',
                        fontWeight: 600, fontSize: '13px', border: 'none', cursor: 'pointer',
                        display: 'flex', alignItems: 'center', gap: '8px',
                        boxShadow: '0 2px 8px rgba(22,163,74,0.25)'
                      }}
                    >
                      <FaUsers size={13} />
                      Staff Activity
                    </button>
                  )}
                  <button onClick={function() { setShowBulkStaffUpload(true); }}
                    style={{
                      background: 'linear-gradient(135deg, #f97316, #ea580c)',
                      color: 'white', padding: '10px 20px', borderRadius: '10px',
                      fontWeight: 600, fontSize: '13px', border: 'none', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: '8px',
                      boxShadow: '0 2px 8px rgba(249,115,22,0.25)'
                    }}
                  >
                    <FaCloudUploadAlt size={13} />
                    Bulk Upload
                  </button>
                  <button onClick={function() { setShowAddStaffModal(true); }}
                    style={{
                      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white', padding: '10px 20px', borderRadius: '10px',
                      fontWeight: 600, fontSize: '13px', border: 'none', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', gap: '8px',
                      boxShadow: '0 2px 8px rgba(239,68,68,0.25)'
                    }}
                  >
                    <FaPlus size={12} />
                    Add Staff
                  </button>
                </div>
              )}
            </div>

            {/* Tab bar — wrapping so all tabs are visible on all screen sizes */}
            <div style={{
              background: 'linear-gradient(135deg, #fff1f2, #ffe4e6, #fecdd3)', borderRadius: '14px', padding: '5px 6px',
              border: '1px solid #fecdd3',
              display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px',
            }}>
              {filteredNavGroups.map(function(group, groupIdx) {
                return (
                  <div key={group.label} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px' }}>
                    {group.items.map(function(item) {
                      var isItemActive = activeTab === item.id;
                      var TabIcon = item.icon;
                      return (
                        <button key={item.id} onClick={function() { setActiveTab(item.id); }}
                          style={{
                            display: 'flex', alignItems: 'center', gap: '6px',
                            padding: '7px 12px', border: 'none', borderRadius: '10px', cursor: 'pointer',
                            background: isItemActive ? 'linear-gradient(135deg, #ef4444, #dc2626)' : 'transparent',
                            color: isItemActive ? 'white' : '#9f1239',
                            fontWeight: isItemActive ? 600 : 500, fontSize: '12.5px',
                            transition: 'all 0.15s', whiteSpace: 'nowrap',
                            boxShadow: isItemActive ? '0 2px 8px rgba(239,68,68,0.3)' : 'none'
                          }}
                        >
                          <TabIcon size={12} style={{ color: isItemActive ? 'white' : '#e11d48' }} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Which-restaurant indicator — for multi-restaurant accounts, make it unmistakable which
            outlet the settings below apply to. Uses the same `selectedRestaurant` the editors save
            against. Hidden for single-restaurant accounts and for the list tabs (Restaurants/Staff). */}
        {restaurants.length > 1 && !['restaurants', 'staff'].includes(activeTab) && selectedRestaurant?.name && (
          <div style={{
            display: 'flex', alignItems: 'center', gap: '10px',
            background: 'linear-gradient(135deg, #fff7ed, #ffedd5)',
            border: '1px solid #fed7aa', borderRadius: '12px',
            padding: '10px 14px', marginBottom: isClient && isMobile ? '12px' : '18px',
            boxShadow: '0 1px 4px rgba(234,88,12,0.08)'
          }}>
            <div style={{ width: 28, height: 28, borderRadius: 8, background: 'linear-gradient(135deg,#f97316,#ea580c)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <FaStore color="white" size={13} />
            </div>
            <div style={{ minWidth: 0 }}>
              <div style={{ fontSize: '10px', fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase', color: '#c2410c' }}>Configuring</div>
              <div style={{ fontSize: '14px', fontWeight: 700, color: '#7c2d12', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{selectedRestaurant.name}</div>
            </div>
            {!(isClient && isMobile) && (
              <span style={{ marginLeft: 'auto', fontSize: '11px', color: '#9a3412', fontWeight: 500, whiteSpace: 'nowrap' }}>Settings below apply to this restaurant</span>
            )}
          </div>
        )}

        {/* Search Bar — only on Restaurants / Staff tabs */}
        {(activeTab === 'restaurants' || activeTab === 'staff') && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '12px',
          padding: isClient && isMobile ? '12px' : '16px',
          marginBottom: isClient && isMobile ? '12px' : '20px',
          border: '1px solid #f1f5f9',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          flexDirection: isClient && isMobile ? 'column' : 'row'
        }}>
          <div style={{
            position: 'relative',
            maxWidth: isClient && isMobile ? '100%' : '400px',
            flex: 1,
            width: isClient && isMobile ? '100%' : 'auto'
          }}>
            <FaSearch style={{
              position: 'absolute',
              left: '12px',
              top: '50%',
              transform: 'translateY(-50%)',
              color: '#9ca3af',
              fontSize: '13px'
            }} />
            <input
              type="text"
              placeholder={activeTab === 'restaurants' ? 'Search restaurants...' : 'Search staff...'}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{
                width: '100%',
                paddingLeft: '38px',
                paddingRight: '14px',
                paddingTop: '10px',
                paddingBottom: '10px',
                border: '1px solid #e2e8f0',
                borderRadius: '10px',
                fontSize: '13px',
                outline: 'none',
                backgroundColor: '#f8fafc',
                transition: 'all 0.2s'
              }}
            />
          </div>
          {isClient && isMobile && (
            <button
              onClick={function() { activeTab === 'restaurants' ? setShowAddRestaurantModal(true) : setShowAddStaffModal(true); }}
              style={{
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: 'white',
                padding: '10px 16px',
                borderRadius: '10px',
                fontWeight: 600,
                fontSize: '13px',
                border: 'none',
                cursor: 'pointer',
                display: 'flex',
                width: '100%',
                justifyContent: 'center',
                alignItems: 'center',
                gap: '8px',
                boxShadow: '0 2px 8px rgba(239,68,68,0.25)'
              }}
            >
              <FaPlus size={12} />
              Add {activeTab === 'restaurants' ? 'Restaurant' : 'Staff'}
            </button>
          )}
        </div>
        )}

        {/* Restaurant Selection for Staff Tab */}
        {activeTab === 'staff' && (
          <div style={{
            backgroundColor: 'white', borderRadius: '12px', border: '1px solid #e5e7eb',
            boxShadow: '0 1px 3px rgba(0,0,0,0.06)', padding: '16px 20px', marginBottom: '16px',
            display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap'
          }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#6b7280', whiteSpace: 'nowrap' }}>Restaurant:</span>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', flex: 1 }}>
              {restaurants.map((restaurant) => (
                <button key={restaurant.id} onClick={() => setSelectedRestaurant(restaurant)}
                  style={{
                    backgroundColor: selectedRestaurant?.id === restaurant.id ? '#111827' : 'white',
                    color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                    padding: '6px 14px', borderRadius: '8px', fontWeight: 500, fontSize: '13px',
                    border: selectedRestaurant?.id === restaurant.id ? '1px solid #111827' : '1px solid #e5e7eb',
                    cursor: 'pointer', transition: 'all 0.15s'
                  }}
                >{restaurant.name}</button>
              ))}
            </div>
            {/* View Toggle */}
            <div style={{ display: 'flex', gap: '2px', marginLeft: 'auto', background: '#f3f4f6', borderRadius: '8px', padding: '3px' }}>
              <button onClick={() => setStaffViewMode('card')}
                style={{
                  padding: '6px 10px', borderRadius: '6px', border: 'none', cursor: 'pointer',
                  fontSize: '12px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px',
                  backgroundColor: staffViewMode === 'card' ? 'white' : 'transparent',
                  color: staffViewMode === 'card' ? '#111827' : '#6b7280',
                  boxShadow: staffViewMode === 'card' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  transition: 'all 0.15s'
                }}
              ><FaTh size={11} /> Cards</button>
              <button onClick={() => setStaffViewMode('table')}
                style={{
                  padding: '6px 10px', borderRadius: '6px', border: 'none', cursor: 'pointer',
                  fontSize: '12px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px',
                  backgroundColor: staffViewMode === 'table' ? 'white' : 'transparent',
                  color: staffViewMode === 'table' ? '#111827' : '#6b7280',
                  boxShadow: staffViewMode === 'table' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  transition: 'all 0.15s'
                }}
              ><FaList size={11} /> Table</button>
            </div>
          </div>
        )}

        {/* Staff sort + role/status filter chips (table + card views) */}
        {activeTab === 'staff' && filteredStaff.length > 0 && (
          <>
            <StaffSortFilterBar ctl={staffSortCtl} total={sortedStaff.length} showSortPicker={staffViewMode !== 'table'}
              roleLabel={(r) => getRoleInfo(r).label} statusLabel={(st) => getStatusInfo(st).label || st} />
            {sortedStaff.length === 0 && (
              <div style={{ textAlign: 'center', padding: '32px 16px', color: '#6b7280', fontSize: 14, background: 'white', borderRadius: 12, border: '1px solid #e5e7eb', marginBottom: 16 }}>
                {t('staffList.noMatches')}{' '}
                <button type="button" onClick={staffSortCtl.clearFilters} style={{ border: 'none', background: 'transparent', color: '#ef4444', fontWeight: 600, cursor: 'pointer' }}>{t('staffList.clearFilters')}</button>
              </div>
            )}
          </>
        )}

        {/* Content Area — only show restaurants/staff grids when on those tabs */}
        {(activeTab === 'restaurants' || activeTab === 'staff') && (activeTab === 'restaurants' ? (
          // Restaurants Grid
          <div style={{
            display: 'grid',
            gridTemplateColumns: isClient && isMobile ? '1fr' : 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '16px'
          }}>
            {filteredRestaurants.map(function(restaurant) {
              var initials = restaurant.name ? restaurant.name.split(' ').map(function(w) { return w[0]; }).join('').substring(0, 2).toUpperCase() : 'R';
              var bgColors = ['#ef4444','#f97316','#eab308','#22c55e','#06b6d4','#3b82f6','#8b5cf6','#ec4899'];
              var colorIdx = restaurant.name ? restaurant.name.charCodeAt(0) % bgColors.length : 0;
              var avatarBg = bgColors[colorIdx];
              var hasCuisine = restaurant.cuisine && Array.isArray(restaurant.cuisine) && restaurant.cuisine.length > 0;
              var hasDetails = restaurant.phone || restaurant.email || restaurant.address || (restaurant.businessType && restaurant.businessType !== 'restaurant');
              var typeLabel = restaurant.businessType ? restaurant.businessType.replace('_', ' ') : 'restaurant';
              return (
              <div key={restaurant.id} style={{
                backgroundColor: 'white',
                borderRadius: '16px',
                transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
                border: '1px solid #e5e7eb',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                position: 'relative',
                overflow: 'hidden',
              }}
              onMouseEnter={function(e) {
                e.currentTarget.style.transform = 'translateY(-4px)';
                e.currentTarget.style.boxShadow = '0 12px 40px rgba(0,0,0,0.12)';
                e.currentTarget.style.borderColor = '#d1d5db';
              }}
              onMouseLeave={function(e) {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.04)';
                e.currentTarget.style.borderColor = '#e5e7eb';
              }}>
                {/* Gradient header strip */}
                <div style={{
                  height: '6px',
                  background: 'linear-gradient(90deg, ' + avatarBg + ', ' + avatarBg + '88)',
                }} />

                <div style={{ padding: '20px 20px 16px' }}>
                  {/* Identity row */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', marginBottom: '16px' }}>
                    <div style={{
                      width: '48px', height: '48px', borderRadius: '14px',
                      background: 'linear-gradient(135deg, ' + avatarBg + ', ' + avatarBg + 'cc)',
                      color: 'white',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '16px', fontWeight: 800, flexShrink: 0,
                      letterSpacing: '0.5px',
                      boxShadow: '0 4px 12px ' + avatarBg + '40',
                    }}>
                      {initials}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '2px' }}>
                        <div style={{ fontSize: '16px', fontWeight: 700, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{restaurant.name}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{
                          display: 'inline-flex', alignItems: 'center', gap: '4px',
                          padding: '2px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 600,
                          backgroundColor: '#f0fdf4', color: '#15803d',
                          textTransform: 'capitalize'
                        }}>{typeLabel}</span>
                        {restaurant.city && (
                          <span style={{ fontSize: '12px', color: '#6b7280' }}>{restaurant.city}</span>
                        )}
                      </div>
                    </div>
                    <span style={{
                      padding: '4px 10px', borderRadius: '8px', fontSize: '11px', fontWeight: 700,
                      backgroundColor: '#f0fdf4', color: '#15803d', border: '1px solid #bbf7d0',
                      flexShrink: 0, letterSpacing: '0.3px', textTransform: 'uppercase'
                    }}>Active</span>
                  </div>

                  {/* Cuisine tags */}
                  {hasCuisine && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '14px' }}>
                      {restaurant.cuisine.slice(0, 4).map(function(c, i) {
                        return <span key={i} style={{
                          padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 500,
                          backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca'
                        }}>{c}</span>;
                      })}
                      {restaurant.cuisine.length > 4 && (
                        <span style={{ padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 500, backgroundColor: '#f3f4f6', color: '#6b7280' }}>+{restaurant.cuisine.length - 4}</span>
                      )}
                    </div>
                  )}

                  {/* Info rows */}
                  <div style={{ background: '#f8fafc', borderRadius: '10px', padding: '12px', marginBottom: '14px' }}>
                    {restaurant.phone && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' }}>
                        <FaPhone size={10} style={{ color: '#9ca3af', flexShrink: 0 }} />
                        <span style={{ fontSize: '12px', color: '#374151', fontWeight: 500 }}>{restaurant.phone}</span>
                      </div>
                    )}
                    {restaurant.email && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' }}>
                        <FaEnvelope size={10} style={{ color: '#9ca3af', flexShrink: 0 }} />
                        <span style={{ fontSize: '12px', color: '#374151', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{restaurant.email}</span>
                      </div>
                    )}
                    {restaurant.address && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' }}>
                        <FaMapMarkerAlt size={10} style={{ color: '#9ca3af', flexShrink: 0 }} />
                        <span style={{ fontSize: '12px', color: '#374151', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{restaurant.address}</span>
                      </div>
                    )}
                    {!hasDetails && !hasCuisine && !restaurant.phone && !restaurant.email && !restaurant.address && (
                      <div style={{ fontSize: '12px', color: '#9ca3af', textAlign: 'center', padding: '2px 0', fontStyle: 'italic' }}>No details added yet</div>
                    )}
                  </div>

                  {/* Stats row */}
                  {(restaurant.staffCount || restaurant.seatingCapacity) && (
                    <div style={{ display: 'flex', gap: '12px', marginBottom: '14px' }}>
                      {restaurant.staffCount && (
                        <div style={{ flex: 1, textAlign: 'center', padding: '8px', borderRadius: '8px', backgroundColor: '#eff6ff', border: '1px solid #dbeafe' }}>
                          <div style={{ fontSize: '16px', fontWeight: 700, color: '#1e40af' }}>{restaurant.staffCount}</div>
                          <div style={{ fontSize: '10px', fontWeight: 600, color: '#3b82f6', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Staff</div>
                        </div>
                      )}
                      {restaurant.seatingCapacity && (
                        <div style={{ flex: 1, textAlign: 'center', padding: '8px', borderRadius: '8px', backgroundColor: '#f5f3ff', border: '1px solid #ede9fe' }}>
                          <div style={{ fontSize: '16px', fontWeight: 700, color: '#5b21b6' }}>{restaurant.seatingCapacity}</div>
                          <div style={{ fontSize: '10px', fontWeight: 600, color: '#7c3aed', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Seats</div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Footer actions */}
                <div style={{ display: 'flex', borderTop: '1px solid #f1f5f9' }}>
                  <button
                    onClick={function() { setSelectedRestaurant(restaurant); setActiveTab('staff'); }}
                    style={{
                      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                      padding: '12px', fontSize: '13px', fontWeight: 600,
                      backgroundColor: 'transparent', color: '#6b7280', border: 'none',
                      borderRight: '1px solid #f1f5f9',
                      cursor: 'pointer', transition: 'all 0.15s'
                    }}
                    onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#f8fafc'; e.currentTarget.style.color = '#111827'; }}
                    onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = '#6b7280'; }}
                  >
                    <FaUsers size={12} /> View Staff
                  </button>
                  <button
                    onClick={function() {
                      setEditRestaurant({
                        id: restaurant.id,
                        name: restaurant.name || '',
                        description: restaurant.description || '',
                        address: restaurant.address || '',
                        city: restaurant.city || '',
                        phone: restaurant.phone || '',
                        email: restaurant.email || '',
                        cuisine: Array.isArray(restaurant.cuisine) ? restaurant.cuisine.join(', ') : (restaurant.cuisine || ''),
                        businessType: restaurant.businessType || 'restaurant',
                        legalBusinessName: restaurant.legalBusinessName || '',
                        gstin: restaurant.gstin || '',
                        staffCount: restaurant.staffCount || '',
                        seatingCapacity: restaurant.seatingCapacity || ''
                      });
                      setShowEditRestaurantModal(true);
                    }}
                    style={{
                      flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                      padding: '12px', fontSize: '13px', fontWeight: 600,
                      backgroundColor: 'transparent', color: '#6b7280', border: 'none',
                      cursor: 'pointer', transition: 'all 0.15s'
                    }}
                    onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#fef2f2'; e.currentTarget.style.color = '#dc2626'; }}
                    onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = 'transparent'; e.currentTarget.style.color = '#6b7280'; }}
                  >
                    <FaEdit size={12} /> Edit Details
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        ) : staffViewMode === 'table' ? (
          // Staff Table View
          <div style={{ backgroundColor: 'white', borderRadius: '12px', border: '1px solid #e5e7eb', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', overflow: 'hidden' }}>
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
                <thead>
                  <tr style={{ background: '#f8fafc', borderBottom: '2px solid #e5e7eb' }}>
                    <SortableTh label={t('staffList.col.name')} sortKey="name" sort={staffSortCtl.sort} onSort={staffSortCtl.setSort} />
                    <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>Phone</th>
                    <th style={{ padding: '12px 16px', textAlign: 'left', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>Gender</th>
                    <SortableTh label={t('staffList.col.role')} sortKey="role" sort={staffSortCtl.sort} onSort={staffSortCtl.setSort} />
                    <SortableTh label={t('staffList.col.status')} sortKey="status" sort={staffSortCtl.sort} onSort={staffSortCtl.setSort} align="center" />
                    <th style={{ padding: '12px 16px', textAlign: 'center', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>Restaurants</th>
                    <SortableTh label={t('staffList.col.userId')} sortKey="userId" sort={staffSortCtl.sort} onSort={staffSortCtl.setSort} />
                    <SortableTh label={t('staffList.col.lastLogin')} sortKey="lastLogin" sort={staffSortCtl.sort} onSort={staffSortCtl.setSort} />
                    <th style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 600, color: '#374151', whiteSpace: 'nowrap' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedStaff.map((member) => {
                    const roleInfo = getRoleInfo(member.role);
                    const isInactive = member.status === 'inactive';
                    return (
                      <tr key={member.id} style={{ borderBottom: '1px solid #f3f4f6', opacity: isInactive ? 0.6 : 1, transition: 'background 0.1s' }}
                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#f9fafb'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'transparent'; }}
                      >
                        <td style={{ padding: '10px 16px', fontWeight: 500, color: '#111827', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{
                              width: '32px', height: '32px', borderRadius: '8px', flexShrink: 0,
                              background: isInactive ? '#f3f4f6' : roleInfo.bg,
                              display: 'flex', alignItems: 'center', justifyContent: 'center'
                            }}>
                              {React.createElement(roleInfo.icon, { size: 13, color: isInactive ? '#9ca3af' : roleInfo.color })}
                            </div>
                            {member.name || 'Unknown'}
                            <StaffIdBadges summary={member.idSummary} />
                          </div>
                        </td>
                        <td style={{ padding: '10px 16px', color: '#6b7280', whiteSpace: 'nowrap' }}>{member.phone || '—'}</td>
                        <td style={{ padding: '10px 16px', color: '#6b7280', whiteSpace: 'nowrap' }}>{staffGenderLabel(member.gender) || '—'}</td>
                        <td style={{ padding: '10px 16px', whiteSpace: 'nowrap' }}>
                          <span style={{
                            padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 600,
                            backgroundColor: roleInfo.bg, color: roleInfo.color
                          }}>{roleInfo.label}</span>
                        </td>
                        <td style={{ padding: '10px 16px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <span style={{
                            padding: '2px 8px', borderRadius: '4px', fontSize: '10px', fontWeight: 700,
                            letterSpacing: '0.04em', textTransform: 'uppercase',
                            backgroundColor: isInactive ? '#fef2f2' : '#f0fdf4',
                            color: isInactive ? '#dc2626' : '#15803d',
                            border: isInactive ? '1px solid #fecaca' : '1px solid #bbf7d0'
                          }}>{isInactive ? 'Inactive' : 'Active'}</span>
                        </td>
                        <td style={{ padding: '10px 16px', textAlign: 'center', whiteSpace: 'nowrap' }}>
                          <span style={{
                            padding: '2px 8px', borderRadius: '4px', fontSize: '10px', fontWeight: 700,
                            letterSpacing: '0.04em',
                            backgroundColor: (member.restaurantCount || 1) > 1 ? '#dbeafe' : '#f3f4f6',
                            color: (member.restaurantCount || 1) > 1 ? '#1d4ed8' : '#6b7280',
                            border: (member.restaurantCount || 1) > 1 ? '1px solid #93c5fd' : '1px solid #e5e7eb'
                          }}>{member.restaurantCount || 1}</span>
                        </td>
                        <td style={{ padding: '10px 16px', whiteSpace: 'nowrap' }}>
                          {member.loginId ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                              <span style={{ fontFamily: 'monospace', fontSize: '12px', fontWeight: 600, color: '#0c4a6e', backgroundColor: '#e0f2fe', padding: '2px 6px', borderRadius: '4px' }}>{member.loginId}</span>
                              <button onClick={() => copyToClipboard(member.loginId, 'userId', member.id)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '2px', color: copiedCredentials[`${member.id}_userId`] ? '#10b981' : '#9ca3af' }}
                                title="Copy User ID"
                              ><FaCopy size={10} /></button>
                            </div>
                          ) : <span style={{ color: '#9ca3af', fontSize: '12px' }}>—</span>}
                        </td>
                        <td style={{ padding: '10px 16px', color: '#6b7280', fontSize: '12px', whiteSpace: 'nowrap' }}>{formatDateTime(member.lastLogin)}</td>
                        <td style={{ padding: '10px 16px', whiteSpace: 'nowrap' }}>
                          <div style={{ display: 'flex', gap: '4px', justifyContent: 'flex-end' }}>
                            <button onClick={() => setSelectedStaff(member)}
                              style={{ background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#6b7280', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                              title="View Details"
                            ><FaEye size={9} /> View</button>
                            {canManageStaff(member.role) && (
                              <button onClick={() => {
                                setSelectedStaff(member);
                                setEditStaffForm({
                                  name: member.name || '',
                                  phone: member.phone || '',
                                  email: member.email || '',
                                  gender: member.gender || '',
                                  role: member.role || 'employee',
                                  pageAccess: withDefaultOnAccess(JSON.parse(JSON.stringify(member.pageAccess || ROLE_DEFAULT_PAGE_ACCESS[member.role] || ROLE_DEFAULT_PAGE_ACCESS.employee))),
                                });
                                setEditingStaff(true);
                              }}
                                style={{ background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#d97706', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                                title="Edit Staff"
                              ><FaEdit size={9} /> Edit</button>
                            )}
                            {canManageStaff(member.role) && (
                              <button onClick={() => toggleStaffStatus(member.id)}
                                style={{ background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: member.status === 'active' ? '#dc2626' : '#059669', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                                title={member.status === 'active' ? 'Deactivate' : 'Activate'}
                              >{member.status === 'active' ? <><FaUserTimes size={9} /></> : <><FaUserCheck size={9} /></>}</button>
                            )}
                            {(currentUserRole === 'owner' || currentUserRole === 'admin') && canManageStaff(member.role) && (
                              <button onClick={() => openResetPasswordModal(member)}
                                style={{ background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#6b7280', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                                title="Reset Password"
                              ><FaKey size={9} /></button>
                            )}
                            {(currentUserRole === 'owner' || currentUserRole === 'admin') && canManageStaff(member.role) && (
                              <button onClick={() => openPinModal(member)}
                                style={{ background: 'none', border: '1px solid #e5e7eb', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: member.pinEnabled === false ? '#9ca3af' : '#7c3aed', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                                title={member.pinEnabled === false ? 'Terminal PIN disabled — set one' : 'Manage Terminal PIN'}
                              ><FaLock size={9} /></button>
                            )}
                            {(currentUserRole === 'owner' || currentUserRole === 'admin') && (
                              <button onClick={() => deleteStaff(member.id, member.name)}
                                style={{ background: 'none', border: 'none', borderRadius: '6px', padding: '4px 8px', cursor: 'pointer', color: '#dc2626', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '3px' }}
                                title="Delete Staff"
                              ><FaTrash size={9} /></button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          // Staff Card Grid
          <div style={{
            display: 'grid',
            gridTemplateColumns: isClient && isMobile ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: '16px'
          }}>
            {sortedStaff.map((member) => {
              const roleInfo = getRoleInfo(member.role);
              const statusInfo = getStatusInfo(member.status);
              const RoleIcon = roleInfo.icon;
              const StatusIcon = statusInfo.icon;
              const isInactive = member.status === 'inactive';

              return (
                <div key={member.id} style={{
                  backgroundColor: isInactive ? '#f9fafb' : 'white',
                  borderRadius: '12px',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                  overflow: 'hidden',
                  transition: 'all 0.2s ease',
                  border: isInactive ? '1px solid #d1d5db' : '1px solid #e5e7eb',
                  cursor: 'pointer',
                  opacity: isInactive ? 0.7 : 1,
                  position: 'relative'
                }}
                onMouseEnter={(e) => {
                  if (!isInactive) {
                    e.currentTarget.style.transform = 'translateY(-2px)';
                    e.currentTarget.style.boxShadow = '0 4px 16px rgba(0,0,0,0.1)';
                  }
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.transform = 'translateY(0)';
                  e.currentTarget.style.boxShadow = '0 1px 3px rgba(0,0,0,0.06)';
                }}>
                  {isInactive && (
                    <div style={{
                      position: 'absolute', top: '8px', right: '8px',
                      padding: '2px 8px', borderRadius: '4px',
                      backgroundColor: '#fef2f2', color: '#dc2626',
                      fontSize: '10px', fontWeight: 700, letterSpacing: '0.04em',
                      border: '1px solid #fecaca', zIndex: 1
                    }}>
                      INACTIVE
                    </div>
                  )}
                  {/* Staff Header */}
                  <div style={{ padding: '16px 20px', borderBottom: '1px solid #f3f4f6' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{
                        width: '40px', height: '40px',
                        backgroundColor: isInactive ? '#f3f4f6' : roleInfo.bg,
                        borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        flexShrink: 0
                      }}>
                        <RoleIcon color={isInactive ? '#9ca3af' : roleInfo.color} size={16} />
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '15px', fontWeight: 600, color: isInactive ? '#6b7280' : '#111827', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{member.name || 'Unknown'}</div>
                        <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '1px' }}>{member.phone || member.email || 'No contact'}</div>
                        {member.idSummary && member.idSummary.count > 0 && <div style={{ marginTop: 4 }}><StaffIdBadges summary={member.idSummary} /></div>}
                      </div>
                      <span style={{
                        padding: '3px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 600,
                        backgroundColor: roleInfo.bg, color: roleInfo.color, border: '1px solid ' + roleInfo.color + '33',
                        flexShrink: 0
                      }}>
                        {roleInfo.label}
                      </span>
                      {(member.restaurantCount || 1) > 1 && (
                        <span style={{
                          padding: '3px 8px', borderRadius: '20px', fontSize: '10px', fontWeight: 700,
                          backgroundColor: '#dbeafe', color: '#1d4ed8', border: '1px solid #93c5fd',
                          flexShrink: 0
                        }}>
                          {member.restaurantCount} restaurants
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Staff Details */}
                  <div style={{ padding: '14px 20px' }}>
                    {/* Login Credentials Section */}
                    <div style={{ 
                      backgroundColor: '#f8fafc', 
                      padding: isClient && isMobile ? '12px' : '16px', 
                      borderRadius: '12px',
                      marginBottom: isClient && isMobile ? '12px' : '16px',
                      border: '1px solid #e5e7eb'
                    }}>
                      <h4 style={{ 
                        fontSize: '14px', 
                        fontWeight: '600', 
                        color: isInactive ? '#6b7280' : '#0c4a6e', 
                        marginBottom: '12px',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px'
                      }}>
                        <FaKey size={12} />
                        Login Credentials
                      </h4>
                      
                      {/* Show credentials if available, otherwise show load button */}
                      {(member.loginId || member.tempPassword || member.credentialsLoaded) ? (
                        <>
                          {/* User ID Badge */}
                          {member.loginId ? <div style={{ marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <FaIdBadge style={{ color: '#0ea5e9', fontSize: '14px' }} />
                            <div style={{ flex: 1 }}>
                              <span style={{ fontSize: '11px', color: '#6b7280', display: 'block' }}>User ID</span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <span style={{ 
                                  fontSize: '13px', 
                                  fontWeight: '600', 
                                  color: '#0c4a6e',
                                  backgroundColor: '#e0f2fe',
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  fontFamily: 'monospace'
                                }}>
                                  {member.loginId || 'N/A'}
                                </span>
                                {member.loginId && (
                                  <button
                                    onClick={() => copyToClipboard(member.loginId, 'userId', member.id)}
                                    style={{
                                      backgroundColor: copiedCredentials[`${member.id}_userId`] ? '#10b981' : '#0ea5e9',
                                      color: 'white',
                                      border: 'none',
                                      borderRadius: '6px',
                                      padding: '4px 8px',
                                      cursor: 'pointer',
                                      fontSize: '11px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      transition: 'all 0.2s'
                                    }}
                                  >
                                    <FaCopy size={10} />
                                    {copiedCredentials[`${member.id}_userId`] ? 'Copied!' : 'Copy'}
                                  </button>
                                )}
                              </div>
                            </div>
                          </div> : null}

                          {/* Password: show when admin-set (temp or reset); hide when user changed from app */}
                          {(member.tempPassword || member.password || member.hasTemporaryPassword) && (
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                              <FaKey style={{ color: '#0ea5e9', fontSize: '14px' }} />
                              <div style={{ flex: 1 }}>
                                <span style={{ fontSize: '11px', color: '#6b7280', display: 'block' }}>Password</span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <span style={{
                                    fontSize: '13px',
                                    fontWeight: '600',
                                    color: '#0c4a6e',
                                    backgroundColor: '#e0f2fe',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    fontFamily: 'monospace',
                                    minWidth: '60px'
                                  }}>
                                    {showPassword[member.id]
                                      ? (member.tempPassword || member.password || 'N/A')
                                      : '••••••'
                                    }
                                  </span>
                                  <button
                                    onClick={() => togglePasswordVisibility(member.id)}
                                    style={{
                                      backgroundColor: '#6b7280',
                                      color: 'white',
                                      border: 'none',
                                      borderRadius: '6px',
                                      padding: '4px 8px',
                                      cursor: 'pointer',
                                      fontSize: '11px',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px'
                                    }}
                                  >
                                    {showPassword[member.id] ? <FaEyeSlash size={10} /> : <FaEye size={10} />}
                                    {showPassword[member.id] ? 'Hide' : 'Show'}
                                  </button>
                                  {(member.tempPassword || member.password) && (
                                    <button
                                      onClick={() => copyToClipboard(member.tempPassword || member.password, 'password', member.id)}
                                      style={{
                                        backgroundColor: copiedCredentials[`${member.id}_password`] ? '#10b981' : '#0ea5e9',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '6px',
                                        padding: '4px 8px',
                                        cursor: 'pointer',
                                        fontSize: '11px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        transition: 'all 0.2s'
                                      }}
                                    >
                                      <FaCopy size={10} />
                                      {copiedCredentials[`${member.id}_password`] ? 'Copied!' : 'Copy'}
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                          )}
                          {/* When we have User ID but no password yet: offer to load (shows password only if admin-set; else "changed by staff") */}
                          {member.loginId && !(member.tempPassword || member.password || member.hasTemporaryPassword) && (
                            <div style={{ marginBottom: '8px' }}>
                              {!member.credentialsLoaded ? (
                                <button
                                  type="button"
                                  onClick={() => fetchStaffCredentials(member.id)}
                                  style={{
                                    backgroundColor: '#e0f2fe',
                                    color: '#0c4a6e',
                                    border: '1px solid #0ea5e9',
                                    borderRadius: '6px',
                                    padding: '6px 10px',
                                    cursor: 'pointer',
                                    fontSize: '11px',
                                    fontWeight: '600',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px'
                                  }}
                                >
                                  <FaEye size={10} />
                                  Show password
                                </button>
                              ) : member.passwordChangedByUser ? (
                                <span style={{ fontSize: '11px', color: '#6b7280', fontStyle: 'italic' }}>
                                  Password changed by staff — not displayed
                                </span>
                              ) : null}
                            </div>
                          )}

                          {/* Show message if available */}
                          {member.credentialsMessage && (
                            <div style={{ 
                              marginTop: '8px', 
                              fontSize: '11px', 
                              color: '#6b7280', 
                              fontStyle: 'italic' 
                            }}>
                              {member.credentialsMessage}
                            </div>
                          )}
                        </>
                      ) : (
                        <div style={{ textAlign: 'center' }}>
                          <button
                            onClick={() => fetchStaffCredentials(member.id)}
                            style={{
                              backgroundColor: '#0ea5e9',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 16px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              fontWeight: '600',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '6px',
                              margin: '0 auto'
                            }}
                          >
                            <FaKey size={12} />
                            Load Credentials
                          </button>
                          <div style={{ 
                            marginTop: '8px', 
                            fontSize: '11px', 
                            color: '#6b7280' 
                          }}>
                            Click to load login credentials
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Page Access Display */}
                    {member.pageAccess && (() => {
                      const enabledPages = PAGE_ACCESS_CONFIG.filter(({ key }) => {
                        const hasGranular = !!FEATURE_OPS[key];
                        return hasGranular
                          ? (typeof member.pageAccess?.[key] === 'object'
                            ? Object.values(member.pageAccess[key]).some(Boolean)
                            : !!member.pageAccess?.[key])
                          : !!member.pageAccess?.[key];
                      });
                      const totalPages = PAGE_ACCESS_CONFIG.length;
                      return (
                        <div style={{
                          backgroundColor: '#f8fafc',
                          padding: '14px',
                          borderRadius: '10px',
                          marginBottom: '14px',
                          border: '1px solid #e5e7eb'
                        }}>
                          <h4 style={{
                            fontSize: '13px',
                            fontWeight: '600',
                            color: '#166534',
                            marginBottom: '10px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px'
                          }}>
                            <FaShieldAlt size={11} />
                            Page Access Permissions
                            <span style={{ fontSize: '11px', fontWeight: '500', color: '#6b7280' }}>
                              ({enabledPages.length} of {totalPages})
                            </span>
                          </h4>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                            {enabledPages.map(({ key, label }) => {
                              const hasGranular = !!FEATURE_OPS[key];
                              const granularCount = hasGranular && typeof member.pageAccess?.[key] === 'object'
                                ? Object.values(member.pageAccess[key]).filter(Boolean).length
                                : null;
                              const granularTotal = hasGranular ? FEATURE_OPS[key].length : null;
                              return (
                                <span key={key} style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px',
                                  padding: '4px 10px',
                                  borderRadius: '20px',
                                  backgroundColor: '#dcfce7',
                                  border: '1px solid #bbf7d0',
                                  fontSize: '11px',
                                  fontWeight: '500',
                                  color: '#166534',
                                  lineHeight: '1.3'
                                }}>
                                  <FaCheck size={8} style={{ color: '#22c55e', flexShrink: 0 }} />
                                  {label}{granularCount !== null ? ` (${granularCount}/${granularTotal})` : ''}
                                </span>
                              );
                            })}
                            {enabledPages.length === 0 && (
                              <span style={{ fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }}>No page access granted</span>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div style={{ display: 'grid', gridTemplateColumns: isClient && isMobile ? '1fr' : '1fr 1fr', gap: isClient && isMobile ? '12px' : '16px', marginBottom: isClient && isMobile ? '12px' : '16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <FaCalendarAlt style={{ color: '#9ca3af', fontSize: '12px' }} />
                        <div>
                          <span style={{ fontSize: '11px', color: '#6b7280', display: 'block' }}>Start Date</span>
                          <span style={{ fontSize: '13px', fontWeight: '500', color: '#1f2937' }}>
                            {formatDate(member.startDate)}
                          </span>
                        </div>
                      </div>
                      
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <FaCalendarAlt style={{ color: '#9ca3af', fontSize: '12px' }} />
                        <div>
                          <span style={{ fontSize: '11px', color: '#6b7280', display: 'block' }}>Last Login</span>
                          <span style={{ fontSize: '13px', fontWeight: '500', color: '#1f2937' }}>
                            {formatDateTime(member.lastLogin)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Dynamic Performance Stats */}
                    {(() => {
                      const stats = getPerformanceStats(member);
                      return (
                        <div style={{ 
                          backgroundColor: '#f8fafc', 
                          padding: '12px', 
                          borderRadius: '10px',
                          marginBottom: '14px',
                          border: '1px solid #e5e7eb'
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ textAlign: 'center' }}>
                              <div style={{ fontSize: '18px', fontWeight: 'bold', color: '#1f2937' }}>
                                {stats.todayValue}
                              </div>
                              <div style={{ fontSize: '11px', color: '#6b7280' }}>{stats.todayLabel}</div>
                            </div>
                            <div style={{ width: '1px', height: '30px', backgroundColor: '#e2e8f0' }} />
                            <div style={{ textAlign: 'center' }}>
                              <div style={{ fontSize: '18px', fontWeight: 'bold', color: '#1f2937' }}>
                                {stats.totalValue}
                              </div>
                              <div style={{ fontSize: '11px', color: '#6b7280' }}>{stats.totalLabel}</div>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                  
                  {/* Actions */}
                  <div style={{ 
                    padding: '12px 20px',
                    display: 'flex', gap: '4px',
                    borderTop: '1px solid #f3f4f6',
                    alignItems: 'center', flexWrap: 'wrap'
                  }}>
                    <button onClick={() => setSelectedStaff(member)}
                      style={{ backgroundColor: 'transparent', color: '#6b7280', padding: '5px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                      title="View Details"
                    ><FaEye size={10} /> View</button>
                    {canManageStaff(member.role) && (
                      <button onClick={() => {
                        setSelectedStaff(member);
                        setEditStaffForm({
                          name: member.name || '',
                          phone: member.phone || '',
                          email: member.email || '',
                          gender: member.gender || '',
                          role: member.role || 'employee',
                          pageAccess: withDefaultOnAccess(JSON.parse(JSON.stringify(member.pageAccess || ROLE_DEFAULT_PAGE_ACCESS[member.role] || ROLE_DEFAULT_PAGE_ACCESS.employee))),
                        });
                        setEditingStaff(true);
                      }}
                        style={{ backgroundColor: 'transparent', color: '#d97706', padding: '5px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                        title="Edit Staff"
                      ><FaEdit size={10} /> Edit</button>
                    )}
                    {canManageStaff(member.role) && (
                      <button onClick={() => toggleStaffStatus(member.id)}
                        style={{ backgroundColor: 'transparent', color: member.status === 'active' ? '#dc2626' : '#059669', padding: '5px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                        title={member.status === 'active' ? 'Deactivate' : 'Activate'}
                      >{member.status === 'active' ? <FaUserTimes size={10} /> : <FaUserCheck size={10} />} {member.status === 'active' ? 'Deactivate' : 'Activate'}</button>
                    )}
                    {(currentUserRole === 'owner' || currentUserRole === 'admin') && canManageStaff(member.role) && (
                      <button onClick={() => openResetPasswordModal(member)}
                        style={{ backgroundColor: 'transparent', color: '#6b7280', padding: '5px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                        title="Reset password"
                      ><FaKey size={10} /> Reset</button>
                    )}
                    {(currentUserRole === 'owner' || currentUserRole === 'admin') && canManageStaff(member.role) && (
                      <button onClick={() => openPinModal(member)}
                        style={{ backgroundColor: 'transparent', color: member.pinEnabled === false ? '#9ca3af' : '#7c3aed', padding: '5px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                        title={member.pinEnabled === false ? 'Terminal PIN disabled — set one' : 'Manage Terminal PIN'}
                      ><FaLock size={10} /> PIN</button>
                    )}
                    <div style={{ flex: 1 }}></div>
                    {(currentUserRole === 'owner' || currentUserRole === 'admin') && (
                      <button onClick={() => deleteStaff(member.id, member.name)}
                        style={{ backgroundColor: 'transparent', color: '#dc2626', padding: '5px 10px', borderRadius: '6px', border: 'none', cursor: 'pointer', fontSize: '11px', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '4px', transition: 'all 0.15s' }}
                        title="Delete Staff"
                      ><FaTrash size={10} /></button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

        {/* Empty States */}
        {activeTab === 'restaurants' && filteredRestaurants.length === 0 && (
          <div style={{
            textAlign: 'center',
            padding: '80px 20px',
            background: 'white',
            borderRadius: '12px',
            border: '1px solid #e5e7eb',
            position: 'relative',
            overflow: 'hidden'
          }}>
            {/* Background Pattern */}
            <div style={{
              position: 'absolute',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: `
                radial-gradient(circle at 20% 80%, rgba(239, 68, 68, 0.05) 0%, transparent 50%),
                radial-gradient(circle at 80% 20%, rgba(239, 68, 68, 0.05) 0%, transparent 50%)
              `,
              zIndex: 0
            }} />
            
            <div style={{ position: 'relative', zIndex: 1 }}>
              <div style={{
                width: '100px',
                height: '100px',
                backgroundColor: '#fef2f2',
                borderRadius: '50%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 24px auto',
                animation: 'bounce 2s infinite'
              }}>
                <FaStore size={40} style={{ color: '#ef4444' }} />
              </div>
              
              <h3 style={{
                fontSize: '32px',
                fontWeight: 'bold',
                marginBottom: '16px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626, #b91c1c)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
                backgroundClip: 'text'
              }}>
                Restaurant Management Ready! 🏪
              </h3>
              
              <p style={{
                fontSize: '18px',
                color: '#374151',
                marginBottom: '8px',
                fontWeight: '500'
              }}>
                {searchTerm ? 'Try different search terms' : 'Create Your First Restaurant'}
              </p>
              
              <p style={{
                color: '#6b7280',
                marginBottom: '32px',
                maxWidth: '500px',
                margin: '0 auto 32px auto',
                fontSize: '16px',
                lineHeight: '1.6'
              }}>
                {searchTerm 
                  ? 'Try adjusting your search criteria or clear the search to see all restaurants.' 
                  : 'Set up your restaurant profile with details, location, and business information to start managing your operations.'
                }
              </p>
              
              <div style={{
                display: 'flex',
                gap: '12px',
                justifyContent: 'center',
                flexWrap: 'wrap'
              }}>
                {searchTerm ? (
                  <button
                    onClick={() => setSearchTerm('')}
                    style={{
                      padding: '16px 32px',
                      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '16px',
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      boxShadow: '0 4px 15px rgba(239, 68, 68, 0.3)',
                      transform: 'translateY(0)'
                    }}
                    onMouseEnter={(e) => {
                      e.target.style.transform = 'translateY(-2px)';
                      e.target.style.boxShadow = '0 8px 25px rgba(239, 68, 68, 0.4)';
                    }}
                    onMouseLeave={(e) => {
                      e.target.style.transform = 'translateY(0)';
                      e.target.style.boxShadow = '0 4px 15px rgba(239, 68, 68, 0.3)';
                    }}
                  >
                    Clear Search
                  </button>
                ) : (
                  <button
                    onClick={() => setShowAddRestaurantModal(true)}
                    style={{
                      padding: '16px 32px',
                      background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '16px',
                      cursor: 'pointer',
                      transition: 'all 0.3s ease',
                      boxShadow: '0 4px 15px rgba(239, 68, 68, 0.3)',
                      transform: 'translateY(0)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                    onMouseEnter={(e) => {
                      e.target.style.transform = 'translateY(-2px)';
                      e.target.style.boxShadow = '0 8px 25px rgba(239, 68, 68, 0.4)';
                    }}
                    onMouseLeave={(e) => {
                      e.target.style.transform = 'translateY(0)';
                      e.target.style.boxShadow = '0 4px 15px rgba(239, 68, 68, 0.3)';
                    }}
                  >
                    <FaPlus size={16} />
{t('admin.addRestaurant')}
                  </button>
                )}
              </div>
            </div>

          </div>
        )}

        {/* Sub-Restaurants — nested under Restaurants tab */}
        {activeTab === 'restaurants' && selectedRestaurant && (
          <div style={{ padding: isClient && isMobile ? '12px' : '24px', paddingTop: 0 }}>
            <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '20px', marginTop: '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FaLayerGroup size={16} style={{ color: '#6b7280' }} />
                  <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Sub-Restaurants</h3>
                  <span style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 500 }}>for {selectedRestaurant.name}</span>
                </div>
                <button
                  onClick={() => { setSubRestaurantForm({ name: '', description: '', menuMode: 'shared', tableMode: 'shared', assignedSections: [], assignedFloorIds: [] }); setShowAddSubRestaurantModal(true); }}
                  style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white', fontSize: '12px', fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px' }}
                >
                  <FaPlus size={10} /> Add
                </button>
              </div>

              {loadingSubRestaurants ? (
                <div style={{ textAlign: 'center', padding: '24px', color: '#6b7280', fontSize: '13px' }}>Loading...</div>
              ) : subRestaurants.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 16px', color: '#9ca3af', backgroundColor: '#f9fafb', borderRadius: '10px', border: '1px dashed #e5e7eb' }}>
                  <FaLayerGroup size={24} style={{ opacity: 0.3, marginBottom: '8px' }} />
                  <p style={{ fontSize: '13px', fontWeight: 500, margin: '0 0 4px' }}>No sub-restaurants yet</p>
                  <p style={{ fontSize: '12px', margin: 0 }}>Create sub-restaurants to manage sections like Bar, Dine-In, etc.</p>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: isClient && isMobile ? '1fr' : '1fr 1fr', gap: '12px' }}>
                  {subRestaurants.map(sub => (
                    <div key={sub.id} style={{
                      backgroundColor: 'white', borderRadius: '12px', border: '1px solid #e5e7eb',
                      boxShadow: '0 1px 2px rgba(0,0,0,0.04)', overflow: 'hidden',
                      opacity: sub.status === 'inactive' ? 0.6 : 1
                    }}>
                      <div style={{ padding: '12px 16px', borderBottom: '1px solid #f3f4f6' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <h4 style={{ fontSize: '14px', fontWeight: 600, color: '#111827', margin: 0 }}>{sub.name}</h4>
                            {sub.description && <p style={{ fontSize: '11px', color: '#6b7280', margin: '2px 0 0' }}>{sub.description}</p>}
                          </div>
                          <span style={{
                            padding: '2px 6px', borderRadius: '4px', fontSize: '9px', fontWeight: 700,
                            textTransform: 'uppercase',
                            backgroundColor: sub.status === 'active' ? '#f0fdf4' : '#fef2f2',
                            color: sub.status === 'active' ? '#15803d' : '#dc2626',
                            border: sub.status === 'active' ? '1px solid #bbf7d0' : '1px solid #fecaca'
                          }}>{sub.status}</span>
                        </div>
                      </div>
                      <div style={{ padding: '10px 16px' }}>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '10px' }}>
                          <span style={{ padding: '2px 8px', borderRadius: '12px', fontSize: '10px', fontWeight: 600, backgroundColor: sub.menuMode === 'shared' ? '#dbeafe' : '#fef3c7', color: sub.menuMode === 'shared' ? '#1d4ed8' : '#92400e' }}>
                            Menu: {sub.menuMode === 'shared' ? 'Shared' : 'Own'}
                          </span>
                          <span style={{ padding: '2px 8px', borderRadius: '12px', fontSize: '10px', fontWeight: 600, backgroundColor: sub.tableMode === 'shared' ? '#dbeafe' : '#fef3c7', color: sub.tableMode === 'shared' ? '#1d4ed8' : '#92400e' }}>
                            Tables: {sub.tableMode === 'shared' ? 'Shared' : 'Own'}
                          </span>
                        </div>
                        {sub.tableMode === 'shared' && sub.assignedSections && sub.assignedSections.length > 0 && (
                          <div style={{ fontSize: '11px', color: '#6b7280', marginBottom: '8px' }}>
                            Sections: {sub.assignedSections.join(', ')}
                          </div>
                        )}
                        <div style={{ display: 'flex', gap: '6px' }}>
                          <button onClick={() => {
                            setEditingSubRestaurant(sub);
                            setSubRestaurantForm({ name: sub.name, description: sub.description || '', menuMode: sub.menuMode, tableMode: sub.tableMode, assignedSections: sub.assignedSections || [], assignedFloorIds: sub.assignedFloorIds || [] });
                            setShowAddSubRestaurantModal(true);
                          }} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #d1d5db', backgroundColor: '#fff', fontSize: '11px', fontWeight: 500, cursor: 'pointer', color: '#374151' }}>Edit</button>
                          <button onClick={() => handleToggleSubRestaurantStatus(sub)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #d1d5db', backgroundColor: '#fff', fontSize: '11px', fontWeight: 500, cursor: 'pointer', color: sub.status === 'active' ? '#dc2626' : '#15803d' }}>
                            {sub.status === 'active' ? 'Deactivate' : 'Activate'}
                          </button>
                          <button onClick={() => { if (confirm('Delete this sub-restaurant?')) handleDeleteSubRestaurant(sub.id); }} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #fecaca', backgroundColor: '#fef2f2', fontSize: '11px', fontWeight: 500, cursor: 'pointer', color: '#dc2626' }}>Delete</button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'staff' && filteredStaff.length === 0 && (
          <div style={{
            textAlign: 'center',
            padding: '80px 20px',
            backgroundColor: 'white',
            borderRadius: '16px',
            border: '1px solid #f1f5f9'
          }}>
            <div style={{
              width: '80px',
              height: '80px',
              backgroundColor: '#f8fafc',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px'
            }}>
              <FaUsers size={32} style={{ color: '#d1d5db' }} />
            </div>
            <h3 style={{
              fontSize: '20px',
              fontWeight: '600',
              color: '#374151',
              margin: '0 0 8px 0'
            }}>
              {!selectedRestaurant ? t('admin.selectRestaurantFirst') : t('admin.noStaffFound')}
            </h3>
            <p style={{
              color: '#6b7280',
              margin: 0,
              fontSize: '14px'
            }}>
              {!selectedRestaurant ? 'Please select a restaurant to manage its staff.' : 
                searchTerm ? 'Try adjusting your search criteria.' : 'Add your first staff member to get started.'}
            </p>
          </div>
        )}

        {/* Sub-Restaurants section is now inside the restaurants tab below */}
      </div>

      {/* Sub-Restaurant Add/Edit Modal */}
      {showAddSubRestaurantModal && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', width: '100%', maxWidth: '500px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
            <div style={{ padding: '20px 24px', borderBottom: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#1e293b' }}>
                {editingSubRestaurant ? 'Edit Sub-Restaurant' : 'Add Sub-Restaurant'}
              </h2>
              <button onClick={() => { setShowAddSubRestaurantModal(false); setEditingSubRestaurant(null); }} style={{ background: 'none', border: 'none', fontSize: '20px', cursor: 'pointer', color: '#6b7280' }}>×</button>
            </div>
            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Name *</label>
                <input value={subRestaurantForm.name} onChange={e => setSubRestaurantForm(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Bar Section, Dine-In Area" style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Description</label>
                <input value={subRestaurantForm.description} onChange={e => setSubRestaurantForm(p => ({ ...p, description: e.target.value }))} placeholder="Optional description" style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', boxSizing: 'border-box' }} />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Menu Mode</label>
                <div style={{ display: 'flex', gap: '12px' }}>
                  {['shared', 'own'].map(mode => (
                    <label key={mode} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: '#374151' }}>
                      <input type="radio" name="menuMode" checked={subRestaurantForm.menuMode === mode} onChange={() => setSubRestaurantForm(p => ({ ...p, menuMode: mode }))} />
                      {mode === 'shared' ? 'Share parent menu' : 'Own menu'}
                    </label>
                  ))}
                </div>
                {subRestaurantForm.menuMode === 'own' && (
                  <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '6px' }}>You can manage the menu items from the Menu page after selecting this sub-restaurant.</p>
                )}
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Table Mode</label>
                <div style={{ display: 'flex', gap: '12px' }}>
                  {['shared', 'own'].map(mode => (
                    <label key={mode} style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '13px', color: '#374151' }}>
                      <input type="radio" name="tableMode" checked={subRestaurantForm.tableMode === mode} onChange={() => setSubRestaurantForm(p => ({ ...p, tableMode: mode }))} />
                      {mode === 'shared' ? 'Share parent tables (by section)' : 'Own tables'}
                    </label>
                  ))}
                </div>
              </div>
              {subRestaurantForm.tableMode === 'shared' && (
                <div>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Assigned Sections (comma-separated)</label>
                  <input value={subRestaurantForm.assignedSections.join(', ')} onChange={e => setSubRestaurantForm(p => ({ ...p, assignedSections: e.target.value.split(',').map(s => s.trim()).filter(Boolean) }))} placeholder="e.g. Bar, Patio" style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', boxSizing: 'border-box' }} />
                  <p style={{ fontSize: '11px', color: '#9ca3af', marginTop: '4px' }}>Enter the section names that match your table/floor sections</p>
                </div>
              )}
            </div>
            <div style={{ padding: '16px 24px', borderTop: '1px solid #f3f4f6', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button onClick={() => { setShowAddSubRestaurantModal(false); setEditingSubRestaurant(null); }} style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: '#fff', fontSize: '13px', fontWeight: 500, cursor: 'pointer', color: '#374151' }}>Cancel</button>
              <button onClick={editingSubRestaurant ? handleUpdateSubRestaurant : handleCreateSubRestaurant} style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>
                {editingSubRestaurant ? 'Save Changes' : 'Create'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Add Restaurant Modal */}
      {showAddRestaurantModal && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: isMobile ? 'flex-end' : 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: isMobile ? '0' : '16px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: isMobile ? '20px 20px 0 0' : '20px',
            boxShadow: '0 25px 60px -12px rgba(0,0,0,0.3)',
            width: '100%',
            maxWidth: '640px',
            maxHeight: isMobile ? '92vh' : '90vh',
            overflow: 'auto',
            border: '1px solid #e5e7eb'
          }}>
            {/* Header */}
            <div style={{
              padding: '20px 24px',
              borderBottom: '1px solid #f1f5f9',
              background: 'linear-gradient(135deg, #fef2f2, #fee2e2)',
              borderRadius: isMobile ? '20px 20px 0 0' : '20px 20px 0 0',
              position: 'sticky', top: 0, zIndex: 1
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#1f2937', margin: 0 }}>Add New Restaurant</h2>
                  <p style={{ fontSize: '13px', color: '#6b7280', margin: '4px 0 0' }}>Fill in the details for your new location</p>
                </div>
                <button
                  onClick={() => setShowAddRestaurantModal(false)}
                  style={{
                    width: '32px', height: '32px', borderRadius: '8px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#6b7280', fontSize: '18px', fontWeight: 'bold',
                    border: '1px solid #e5e7eb', backgroundColor: 'white',
                    cursor: 'pointer', transition: 'all 0.15s'
                  }}
                  onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#f3f4f6'; }}
                  onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = 'white'; }}
                >
                  &times;
                </button>
              </div>
            </div>

            <form onSubmit={handleAddRestaurant} style={{ padding: '20px 24px' }}>
              {/* Section: Basic Info */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Basic Information</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Restaurant Name *</label>
                    <input type="text" required value={newRestaurant.name}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, name: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', transition: 'border-color 0.2s' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="e.g. Pizza Paradise" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Business Type</label>
                    <select value={newRestaurant.businessType}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, businessType: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', cursor: 'pointer' }}>
                      <option value="restaurant">Restaurant</option>
                      <option value="cafe">Cafe</option>
                      <option value="bar">Bar</option>
                      <option value="bakery">Bakery</option>
                      <option value="ice_cream">Ice Cream</option>
                      <option value="qsr">QSR / Fast Food</option>
                      <option value="cloud_kitchen">Cloud Kitchen</option>
                      <option value="food_truck">Food Truck</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Cuisine</label>
                    <input type="text" value={newRestaurant.cuisine}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, cuisine: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Indian, Chinese, Italian" />
                    <span style={{ fontSize: '10px', color: '#9ca3af', marginTop: '4px', display: 'block' }}>Separate multiple cuisines with commas</span>
                  </div>
                  <div style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Description</label>
                    <textarea value={newRestaurant.description}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, description: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', minHeight: '60px', resize: 'vertical' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Brief description of your restaurant" />
                  </div>
                </div>
              </div>

              {/* Section: Contact & Location */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Contact & Location</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Phone</label>
                    <input type="tel" value={newRestaurant.phone}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, phone: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="+91 98765 43210" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Email</label>
                    <input type="email" value={newRestaurant.email}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, email: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="hello@restaurant.com" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>City</label>
                    <input type="text" value={newRestaurant.city}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, city: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Mumbai" />
                  </div>
                  <div style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Address</label>
                    <input type="text" value={newRestaurant.address}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, address: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Full address" />
                  </div>
                </div>
              </div>

              {/* Section: Business Details */}
              <div style={{ marginBottom: '24px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Business Details</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Legal Business Name</label>
                    <input type="text" value={newRestaurant.legalBusinessName}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, legalBusinessName: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Legal entity name" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>GSTIN</label>
                    <input type="text" value={newRestaurant.gstin}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, gstin: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="22AAAAA0000A1Z5" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Staff Count</label>
                    <input type="number" value={newRestaurant.staffCount}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, staffCount: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      placeholder="10" min="0" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Seating Capacity</label>
                    <input type="number" value={newRestaurant.seatingCapacity}
                      onChange={(e) => setNewRestaurant({ ...newRestaurant, seatingCapacity: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      placeholder="50" min="0" />
                  </div>
                </div>
              </div>

              {/* Buttons */}
              <div style={{ display: 'flex', gap: '12px' }}>
                <button type="button" onClick={() => setShowAddRestaurantModal(false)}
                  style={{ flex: 1, backgroundColor: '#f3f4f6', color: '#374151', padding: '12px 20px', borderRadius: '12px', fontWeight: 600, fontSize: '14px', border: 'none', cursor: 'pointer', transition: 'all 0.2s' }}
                  onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#e5e7eb'; }}
                  onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = '#f3f4f6'; }}>
                  Cancel
                </button>
                <button type="submit" disabled={loading}
                  style={{ flex: 1, background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white', padding: '12px 20px', borderRadius: '12px', fontWeight: 700, fontSize: '14px', border: 'none', cursor: loading ? 'not-allowed' : 'pointer', transition: 'all 0.2s', opacity: loading ? 0.7 : 1, boxShadow: '0 4px 14px rgba(239,68,68,0.3)' }}>
                  {loading ? t('admin.adding') : t('admin.addRestaurant')}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Edit Restaurant Modal */}
      {showEditRestaurantModal && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.5)',
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: isMobile ? 'flex-end' : 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: isMobile ? '0' : '16px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: isMobile ? '20px 20px 0 0' : '20px',
            boxShadow: '0 25px 60px -12px rgba(0,0,0,0.3)',
            width: '100%',
            maxWidth: '640px',
            maxHeight: isMobile ? '92vh' : '90vh',
            overflow: 'auto',
            border: '1px solid #e5e7eb'
          }}>
            {/* Header */}
            <div style={{
              padding: '20px 24px',
              borderBottom: '1px solid #f1f5f9',
              background: 'linear-gradient(135deg, #fef2f2, #fee2e2)',
              borderRadius: isMobile ? '20px 20px 0 0' : '20px 20px 0 0',
              position: 'sticky', top: 0, zIndex: 1
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div>
                  <h2 style={{ fontSize: '20px', fontWeight: 800, color: '#1f2937', margin: 0 }}>Edit Restaurant</h2>
                  <p style={{ fontSize: '13px', color: '#6b7280', margin: '4px 0 0' }}>Update your restaurant details</p>
                </div>
                <button
                  onClick={() => setShowEditRestaurantModal(false)}
                  style={{
                    width: '32px', height: '32px', borderRadius: '8px',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: '#6b7280', fontSize: '18px', fontWeight: 'bold',
                    border: '1px solid #e5e7eb', backgroundColor: 'white',
                    cursor: 'pointer', transition: 'all 0.15s'
                  }}
                  onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#f3f4f6'; }}
                  onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = 'white'; }}
                >
                  &times;
                </button>
              </div>
            </div>

            <form onSubmit={handleEditRestaurant} style={{ padding: '20px 24px' }}>
              {/* Section: Basic Info */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Basic Information</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Restaurant Name *</label>
                    <input type="text" required value={editRestaurant.name}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, name: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', transition: 'border-color 0.2s' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Restaurant name" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Business Type</label>
                    <select value={editRestaurant.businessType}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, businessType: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', cursor: 'pointer' }}>
                      <option value="restaurant">Restaurant</option>
                      <option value="cafe">Cafe</option>
                      <option value="bar">Bar</option>
                      <option value="bakery">Bakery</option>
                      <option value="ice_cream">Ice Cream</option>
                      <option value="qsr">QSR / Fast Food</option>
                      <option value="cloud_kitchen">Cloud Kitchen</option>
                      <option value="food_truck">Food Truck</option>
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Cuisine</label>
                    <input type="text" value={editRestaurant.cuisine}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, cuisine: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Indian, Chinese, Italian" />
                    <span style={{ fontSize: '10px', color: '#9ca3af', marginTop: '4px', display: 'block' }}>Separate multiple cuisines with commas</span>
                  </div>
                  <div style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Description</label>
                    <textarea value={editRestaurant.description}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, description: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb', minHeight: '60px', resize: 'vertical' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Brief description of your restaurant" />
                  </div>
                </div>
              </div>

              {/* Section: Contact & Location */}
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Contact & Location</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Phone</label>
                    <input type="tel" value={editRestaurant.phone}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, phone: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="+91 98765 43210" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Email</label>
                    <input type="email" value={editRestaurant.email}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, email: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="hello@restaurant.com" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>City</label>
                    <input type="text" value={editRestaurant.city}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, city: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Mumbai" />
                  </div>
                  <div style={{ gridColumn: isMobile ? '1' : '1 / -1' }}>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Address</label>
                    <input type="text" value={editRestaurant.address}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, address: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Full address" />
                  </div>
                </div>
              </div>

              {/* Section: Business Details */}
              <div style={{ marginBottom: '24px' }}>
                <div style={{ fontSize: '11px', fontWeight: 700, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '1px', marginBottom: '12px' }}>Business Details</div>
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Legal Business Name</label>
                    <input type="text" value={editRestaurant.legalBusinessName}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, legalBusinessName: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="Legal entity name" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>GSTIN</label>
                    <input type="text" value={editRestaurant.gstin}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, gstin: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      onFocus={function(e) { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                      onBlur={function(e) { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                      placeholder="22AAAAA0000A1Z5" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Staff Count</label>
                    <input type="number" value={editRestaurant.staffCount}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, staffCount: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      placeholder="10" min="0" />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Seating Capacity</label>
                    <input type="number" value={editRestaurant.seatingCapacity}
                      onChange={(e) => setEditRestaurant({ ...editRestaurant, seatingCapacity: e.target.value })}
                      style={{ width: '100%', padding: '10px 12px', border: '1.5px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f9fafb' }}
                      placeholder="50" min="0" />
                  </div>
                </div>
              </div>

              {/* Buttons */}
              <div style={{ display: 'flex', gap: '12px' }}>
                <button type="button" onClick={() => setShowEditRestaurantModal(false)}
                  style={{ flex: 1, backgroundColor: '#f3f4f6', color: '#374151', padding: '12px 20px', borderRadius: '12px', fontWeight: 600, fontSize: '14px', border: 'none', cursor: 'pointer', transition: 'all 0.2s' }}
                  onMouseEnter={function(e) { e.currentTarget.style.backgroundColor = '#e5e7eb'; }}
                  onMouseLeave={function(e) { e.currentTarget.style.backgroundColor = '#f3f4f6'; }}>
                  Cancel
                </button>
                <button type="submit" disabled={editLoading}
                  style={{ flex: 1, background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white', padding: '12px 20px', borderRadius: '12px', fontWeight: 700, fontSize: '14px', border: 'none', cursor: editLoading ? 'not-allowed' : 'pointer', transition: 'all 0.2s', opacity: editLoading ? 0.7 : 1, boxShadow: '0 4px 14px rgba(239,68,68,0.3)' }}>
                  {editLoading ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Bulk Staff Upload Modal */}
      <BulkStaffUpload
        isOpen={showBulkStaffUpload}
        onClose={() => setShowBulkStaffUpload(false)}
        restaurantId={selectedRestaurant?.id}
        onStaffAdded={() => {
          // Refresh staff list
          if (selectedRestaurant) {
            apiClient.getStaff(selectedRestaurant.id).then(r => setStaff(r.staff || [])).catch(() => {});
          }
        }}
      />

      {/* Add Staff Modal */}
      {showAddStaffModal && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.6)',
          backdropFilter: 'blur(4px)',
          WebkitBackdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: isMobile ? 'flex-end' : 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: isMobile ? '0' : '20px',
          animation: 'modalFadeIn 0.2s ease-out'
        }}>
          <style>{`
            @keyframes modalFadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes modalSlideUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: none; } }
            .staff-modal-input { width: 100%; padding: 10px 14px; border: 1.5px solid #e5e7eb; border-radius: 10px; font-size: 14px; outline: none; background: white; transition: all 0.2s; box-sizing: border-box; font-family: inherit; }
            .staff-modal-input:focus { border-color: #ef4444; box-shadow: 0 0 0 3px rgba(239,68,68,0.08); }
            .staff-modal-input::placeholder { color: #9ca3af; }
            .staff-modal-label { display: block; font-size: 13px; font-weight: 600; color: '#374151'; margin-bottom: 6px; letter-spacing: -0.01em; }
          `}</style>
          <div
            onClick={(e) => { if (e.target === e.currentTarget) setShowAddStaffModal(false); }}
            style={{ display: 'contents' }}
          />
          <div style={{
            backgroundColor: 'white',
            borderRadius: isMobile ? '20px 20px 0 0' : '20px',
            boxShadow: '0 25px 60px -12px rgba(0,0,0,0.3)',
            width: '100%',
            maxWidth: isMobile ? '100%' : '680px',
            maxHeight: isMobile ? '92vh' : '88vh',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            animation: 'modalSlideUp 0.25s ease-out'
          }}>
            {/* Header */}
            <div style={{
              padding: isMobile ? '16px 20px' : '20px 28px',
              borderBottom: '1px solid #f1f5f9',
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                <div style={{
                  width: '40px', height: '40px', borderRadius: '12px',
                  background: 'linear-gradient(135deg, #fef2f2, #fee2e2)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: '18px'
                }}>
                  <FaUserPlus size={16} color="#ef4444" />
                </div>
                <div>
                  <h2 style={{ fontSize: isMobile ? '16px' : '18px', fontWeight: '700', color: '#111827', margin: 0, letterSpacing: '-0.02em' }}>
                    {t('admin.addNewStaff')}
                  </h2>
                  <p style={{ fontSize: '12px', color: '#9ca3af', margin: 0, marginTop: '2px' }}>Fill in details to create a new team member</p>
                </div>
              </div>
              <button
                onClick={() => setShowAddStaffModal(false)}
                style={{
                  width: '32px', height: '32px', borderRadius: '10px',
                  border: '1px solid #e5e7eb', backgroundColor: 'white',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  color: '#6b7280', fontSize: '16px', transition: 'all 0.15s'
                }}
                onMouseEnter={(e) => { e.target.style.backgroundColor = '#f3f4f6'; }}
                onMouseLeave={(e) => { e.target.style.backgroundColor = 'white'; }}
              >
                <FaTimes size={12} />
              </button>
            </div>

            <form onSubmit={handleAddStaff} style={{
              padding: isMobile ? '16px 20px' : '20px 28px',
              overflowY: 'auto',
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              WebkitOverflowScrolling: 'touch',
              gap: '20px'
            }}>
              {/* Section: Personal Info */}
              <div>
                <div style={{
                  fontSize: '11px', fontWeight: '700', color: '#9ca3af',
                  textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px'
                }}>Personal Information</div>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
                  gap: '14px'
                }}>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Full Name <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      className="staff-modal-input"
                      type="text"
                      required
                      value={newStaff.name}
                      onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                      placeholder="John Doe"
                    />
                  </div>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Phone {newStaff.role !== 'kitchen_display' && <span style={{ color: '#ef4444' }}>*</span>}
                    </label>
                    <input
                      className="staff-modal-input"
                      type="tel"
                      required={newStaff.role !== 'kitchen_display'}
                      value={newStaff.phone}
                      onChange={(e) => setNewStaff({ ...newStaff, phone: e.target.value })}
                      placeholder="+91 98765 43210"
                    />
                  </div>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Email
                    </label>
                    <input
                      className="staff-modal-input"
                      type="email"
                      value={newStaff.email}
                      onChange={(e) => setNewStaff({ ...newStaff, email: e.target.value })}
                      placeholder="staff@company.com"
                    />
                  </div>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Start Date <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      className="staff-modal-input"
                      type="date"
                      required
                      value={newStaff.startDate}
                      onChange={(e) => setNewStaff({ ...newStaff, startDate: e.target.value })}
                    />
                  </div>
                  <div style={{ gridColumn: isMobile ? undefined : '1 / -1' }}>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Gender
                    </label>
                    <StaffGenderPicker value={newStaff.gender} onChange={(g) => setNewStaff({ ...newStaff, gender: g })} />
                  </div>
                  <div style={{ gridColumn: isMobile ? undefined : '1 / -1' }}>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Address
                    </label>
                    <input
                      className="staff-modal-input"
                      type="text"
                      value={newStaff.address}
                      onChange={(e) => setNewStaff({ ...newStaff, address: e.target.value })}
                      placeholder="Residential address"
                    />
                  </div>
                </div>
              </div>

              {/* Divider */}
              <div style={{ height: '1px', background: '#f1f5f9' }} />

              {/* Section: Login & Role */}
              <div>
                <div style={{
                  fontSize: '11px', fontWeight: '700', color: '#9ca3af',
                  textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px'
                }}>Login & Role</div>
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
                  gap: '14px'
                }}>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Username <span style={{ color: '#9ca3af', fontWeight: 400 }}>(optional)</span>
                    </label>
                    <input
                      className="staff-modal-input"
                      type="text"
                      value={newStaff.username}
                      onChange={(e) => setNewStaff({ ...newStaff, username: e.target.value })}
                      placeholder="john_doe"
                    />
                    <p style={{ fontSize: '11px', color: '#9ca3af', margin: '4px 0 0 0' }}>Letters, numbers, underscore. Must be unique.</p>
                  </div>
                  <div>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Role <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <select
                      className="staff-modal-input"
                      value={newStaff.role}
                      onChange={(e) => {
                        const selectedRole = e.target.value;
                        const roleDefaults = ROLE_DEFAULT_PAGE_ACCESS[selectedRole];
                        if (roleDefaults) {
                          setNewStaff(prev => ({ ...prev, role: selectedRole, pageAccess: JSON.parse(JSON.stringify(roleDefaults)) }));
                        } else {
                          setNewStaff(prev => ({ ...prev, role: selectedRole }));
                        }
                      }}
                      style={{ cursor: 'pointer' }}
                    >
                      {staffRoleOptions.map(role => {
                        if (role === 'admin' && currentUserRole !== 'owner') return null;
                        return (
                          <option key={role} value={role}>
                            {roleLabel(role)}
                          </option>
                        );
                      })}
                      <option value="custom">+ Custom Role</option>
                    </select>
                  </div>
                </div>
                {newStaff.role !== 'kitchen_display' && (
                <AlsoWorksAs value={newStaff.extraRoles || []} mainRole={newStaff.role} roleOptions={staffRoleOptions.filter(r => r !== 'kitchen_display')}
                  labelFor={(r) => roleLabel(r)}
                  onChange={(extraRoles) => setNewStaff(prev => ({ ...prev, extraRoles }))} />
                )}
                {ROLE_DESCRIPTIONS[newStaff.role] && (
                  <div style={{
                    marginTop: '10px', padding: '10px 14px',
                    background: '#f0f9ff',
                    borderLeft: '3px solid #3b82f6', borderRadius: '0 10px 10px 0',
                    fontSize: '12px', color: '#475569', lineHeight: '1.5'
                  }}>
                    <span style={{ fontWeight: 700, color: '#1e40af' }}>{newStaff.role === 'kitchen_display' ? roleLabel(newStaff.role) : newStaff.role?.charAt(0).toUpperCase() + newStaff.role?.slice(1)}:</span>{' '}
                    {ROLE_DESCRIPTIONS[newStaff.role]}
                  </div>
                )}
                {newStaff.role === 'kitchen_display' && (
                  <KitchenDisplaySettings value={newStaff.kitchenDisplay}
                    onChange={(kitchenDisplay) => setNewStaff(prev => ({ ...prev, kitchenDisplay }))} />
                )}

                {/* Custom Role Input */}
                {newStaff.role === 'custom' && (
                  <div style={{ marginTop: '12px' }}>
                    <label className="staff-modal-label" style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>
                      Custom Role Name <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        className="staff-modal-input"
                        type="text"
                        value={newCustomRole}
                        onChange={(e) => {
                          const value = e.target.value.toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').replace(/^\s+/, '');
                          if (!['owner', 'admin'].includes(value)) {
                            setNewCustomRole(value);
                          }
                        }}
                        placeholder="e.g. supervisor, cashier"
                        style={{ flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const r = newCustomRole.trim();
                          if (r && !['owner', 'admin', 'custom'].includes(r)) {
                            if (!staffRoleOptions.includes(r)) setCustomRoles([...customRoles, r]);
                            setNewStaff({ ...newStaff, role: r });
                            setNewCustomRole('');
                          }
                        }}
                        disabled={!newCustomRole.trim()}
                        style={{
                          padding: '10px 18px',
                          backgroundColor: newCustomRole.trim() ? '#10b981' : '#e5e7eb',
                          color: newCustomRole.trim() ? 'white' : '#9ca3af',
                          border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '13px',
                          cursor: newCustomRole.trim() ? 'pointer' : 'not-allowed',
                          transition: 'all 0.15s'
                        }}
                      >
                        Add
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Divider */}
              <div style={{ height: '1px', background: '#f1f5f9' }} />

              {/* Section: Permissions */}
              <div>
                <div style={{
                  fontSize: '11px', fontWeight: '700', color: '#9ca3af',
                  textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px'
                }}>Page Access Permissions</div>
                {selectedRestaurant?.rolesV2 === true && (
                  <div role="note" style={{ background: '#eef2ff', border: '1px solid #c7d2fe', color: '#3730a3', borderRadius: '10px', padding: '10px 12px', fontSize: '12.5px', marginBottom: '12px' }}>
                    Roles are on for this restaurant: access comes from the role you pick above. Change what a role can do in Admin → Roles.
                  </div>
                )}

                {/* #5 Copy powers — clone another staff member's permissions into this one */}
                {Array.isArray(staff) && staff.length > 0 && (
                  <div style={{ marginBottom: '12px' }}>
                    <label style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '5px' }}>
                      Copy permissions from another staff
                    </label>
                    <select
                      value=""
                      onChange={(e) => {
                        const src = staff.find(m => m.id === e.target.value);
                        if (src) {
                          const pa = withDefaultOnAccess(JSON.parse(JSON.stringify(src.pageAccess || ROLE_DEFAULT_PAGE_ACCESS[src.role] || ROLE_DEFAULT_PAGE_ACCESS.employee)));
                          setNewStaff(prev => ({ ...prev, pageAccess: pa }));
                        }
                      }}
                      style={{
                        width: '100%', padding: '10px 12px', fontSize: '13px',
                        border: '1.5px solid #e5e7eb', borderRadius: '10px', outline: 'none',
                        backgroundColor: 'white', boxSizing: 'border-box',
                      }}
                    >
                      <option value="">— Select a staff member to copy their access —</option>
                      {staff.map(m => (
                        <option key={m.id} value={m.id}>{(m.name || m.loginId || 'Staff')} ({m.role || 'staff'})</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Search dropdown */}
                <div ref={newPermDropdownRef} style={{ position: 'relative', marginBottom: '12px' }}>
                  <div style={{ position: 'relative' }}>
                    <FaSearch size={12} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }} />
                    <input
                      type="text"
                      placeholder="Search permissions..."
                      value={newPermSearch}
                      onChange={(e) => { setNewPermSearch(e.target.value); setNewPermDropdownOpen(true); }}
                      onFocus={() => setNewPermDropdownOpen(true)}
                      style={{
                        width: '100%', padding: '10px 12px 10px 34px', fontSize: '13px',
                        border: '1.5px solid #e5e7eb', borderRadius: '10px', outline: 'none',
                        backgroundColor: 'white', boxSizing: 'border-box',
                        transition: 'border-color 0.15s'
                      }}
                      onKeyDown={(e) => { if (e.key === 'Escape') setNewPermDropdownOpen(false); }}
                    />
                  </div>
                  {newPermDropdownOpen && (
                    <div style={{
                      position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                      backgroundColor: 'white', border: '1.5px solid #e5e7eb', borderRadius: '10px',
                      marginTop: '4px', maxHeight: '260px', overflowY: 'auto',
                      boxShadow: '0 8px 24px rgba(0,0,0,0.12)'
                    }}>
                      {['main', 'more', 'staff'].map(category => {
                        const items = PAGE_ACCESS_CONFIG.filter(p =>
                          p.category === category &&
                          p.label.toLowerCase().includes(newPermSearch.toLowerCase())
                        );
                        if (items.length === 0) return null;
                        return (
                          <div key={category}>
                            <div style={{
                              fontSize: '10px', fontWeight: '700', color: '#9ca3af',
                              textTransform: 'uppercase', letterSpacing: '0.06em',
                              padding: '8px 14px 4px', userSelect: 'none'
                            }}>
                              {category === 'main' ? 'Main Pages' : category === 'more' ? 'More Pages' : 'Staff management'}{category === 'staff' && <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: '11px', color: '#6b7280', marginTop: '2px', lineHeight: 1.4 }}>Let this person run one of these like a manager. Owners and managers already have them.</div>}{category === 'more' && <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: '11px', color: '#6b7280', marginTop: '2px', lineHeight: 1.4 }}>Their own meetings, shifts &amp; leave, event calendar, repairs and suggestions are always in their More menu — no tick needed. Tick these only to open the owner&apos;s pages.</div>}
                            </div>
                            {items.map(({ key, label }) => {
                              const hasGranular = !!FEATURE_OPS[key];
                              const isEnabled = hasGranular
                                ? (typeof newStaff.pageAccess[key] === 'object'
                                  ? Object.values(newStaff.pageAccess[key]).some(Boolean)
                                  : !!newStaff.pageAccess[key])
                                : !!newStaff.pageAccess[key];
                              return (
                                <div
                                  key={key}
                                  onClick={() => {
                                    if (hasGranular) {
                                      const ops = FEATURE_OPS[key];
                                      const allEnabled = {};
                                      ops.forEach(op => allEnabled[op] = true);
                                      setNewStaff(prev => ({
                                        ...prev,
                                        pageAccess: { ...prev.pageAccess, [key]: isEnabled ? false : allEnabled }
                                      }));
                                    } else {
                                      setNewStaff(prev => ({
                                        ...prev,
                                        pageAccess: { ...prev.pageAccess, [key]: !isEnabled }
                                      }));
                                    }
                                  }}
                                  style={{
                                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                    padding: '9px 14px', cursor: 'pointer',
                                    backgroundColor: isEnabled ? '#f0fdf4' : 'transparent',
                                    transition: 'background-color 0.1s'
                                  }}
                                  onMouseEnter={(e) => { if (!isEnabled) e.currentTarget.style.backgroundColor = '#f9fafb'; }}
                                  onMouseLeave={(e) => { if (!isEnabled) e.currentTarget.style.backgroundColor = 'transparent'; else e.currentTarget.style.backgroundColor = '#f0fdf4'; }}
                                >
                                  <span style={{ fontSize: '13px', fontWeight: '500', color: '#374151' }}>{label}</span>
                                  {isEnabled && <FaCheck size={12} style={{ color: '#22c55e' }} />}
                                </div>
                              );
                            })}
                          </div>
                        );
                      })}
                      {PAGE_ACCESS_CONFIG.filter(p => p.label.toLowerCase().includes(newPermSearch.toLowerCase())).length === 0 && (
                        <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: '#9ca3af' }}>No matching permissions</div>
                      )}
                    </div>
                  )}
                </div>

                {/* Enabled permission chips */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                  {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                    const hasGranular = !!FEATURE_OPS[key];
                    return hasGranular
                      ? (typeof newStaff.pageAccess[key] === 'object'
                        ? Object.values(newStaff.pageAccess[key]).some(Boolean)
                        : !!newStaff.pageAccess[key])
                      : !!newStaff.pageAccess[key];
                  }).map(({ key, label }) => (
                    <span key={key} style={{
                      display: 'inline-flex', alignItems: 'center', gap: '6px',
                      padding: '5px 12px', borderRadius: '20px',
                      backgroundColor: '#dcfce7', border: '1px solid #bbf7d0',
                      fontSize: '12px', fontWeight: '500', color: '#166534'
                    }}>
                      {label}
                      <FaTimes
                        size={10}
                        style={{ cursor: 'pointer', color: '#16a34a' }}
                        onClick={() => {
                          setNewStaff(prev => ({
                            ...prev,
                            pageAccess: { ...prev.pageAccess, [key]: false }
                          }));
                        }}
                      />
                    </span>
                  ))}
                  {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                    const hasGranular = !!FEATURE_OPS[key];
                    return hasGranular
                      ? (typeof newStaff.pageAccess[key] === 'object'
                        ? Object.values(newStaff.pageAccess[key]).some(Boolean)
                        : !!newStaff.pageAccess[key])
                      : !!newStaff.pageAccess[key];
                  }).length === 0 && (
                    <span style={{ fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }}>No permissions selected. Use the search above to add.</span>
                  )}
                </div>

                {/* Granular sub-operations for features with FEATURE_OPS */}
                {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                  return !!FEATURE_OPS[key] && typeof newStaff.pageAccess[key] === 'object' && Object.values(newStaff.pageAccess[key]).some(Boolean);
                }).map(({ key, label }) => (
                  <div key={key} style={{
                    marginBottom: '10px', padding: '10px 12px',
                    backgroundColor: '#f0fdf4', borderRadius: '10px',
                    border: '1px solid #dcfce7'
                  }}>
                    <div style={{ fontSize: '12px', fontWeight: '600', color: '#166534', marginBottom: '8px' }}>
                      {label} operations
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {FEATURE_OPS[key].map(op => {
                        const isOn = !!newStaff.pageAccess[key]?.[op];
                        return (
                          <span
                            key={op}
                            onClick={() => {
                              const updated = { ...newStaff.pageAccess[key], [op]: !isOn };
                              const anyChecked = Object.values(updated).some(Boolean);
                              setNewStaff(prev => ({
                                ...prev,
                                pageAccess: { ...prev.pageAccess, [key]: anyChecked ? updated : false }
                              }));
                            }}
                            style={{
                              display: 'inline-flex', alignItems: 'center', gap: '4px',
                              padding: '4px 10px', borderRadius: '20px', cursor: 'pointer',
                              fontSize: '11px', fontWeight: '500', userSelect: 'none',
                              backgroundColor: isOn ? '#dcfce7' : '#f3f4f6',
                              color: isOn ? '#166534' : '#6b7280',
                              border: `1px solid ${isOn ? '#86efac' : '#e5e7eb'}`,
                              transition: 'all 0.15s'
                            }}
                          >
                            {isOn && <FaCheck size={8} />}
                            {key === 'admin' ? (ADMIN_TAB_LABELS[op] || op) : (OP_LABELS[op] || op)}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                ))}

                <p style={{ fontSize: '11px', color: '#9ca3af', margin: '0' }}>
                  {t('admin.selectPageAccess')}
                </p>
              </div>

              {/* Multi-Restaurant Access */}
              {restaurants.length > 1 && (
                <>
                  <div style={{ height: '1px', background: '#f1f5f9' }} />
                  <div>
                    <div style={{
                      fontSize: '11px', fontWeight: '700', color: '#9ca3af',
                      textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: '12px'
                    }}>Multi-Restaurant Access</div>
                    <p style={{ fontSize: '12px', color: '#6b7280', marginBottom: '10px' }}>
                      This staff member will be added to <strong>{selectedRestaurant?.name}</strong>. Select additional restaurants they should have access to:
                    </p>
                    {/* Already selected additional restaurants */}
                    {newStaff.additionalRestaurantIds.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                        {newStaff.additionalRestaurantIds.map(rId => {
                          const r = restaurants.find(x => x.id === rId);
                          return (
                            <div key={rId} style={{
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                              padding: '8px 12px', backgroundColor: '#fff', borderRadius: '8px',
                              border: '1px solid #e5e7eb'
                            }}>
                              <span style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{r?.name || rId}</span>
                              <button
                                type="button"
                                onClick={() => setNewStaff(prev => ({
                                  ...prev,
                                  additionalRestaurantIds: prev.additionalRestaurantIds.filter(id => id !== rId)
                                }))}
                                style={{
                                  padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 600,
                                  border: '1px solid #fecaca', backgroundColor: '#fef2f2', color: '#dc2626',
                                  cursor: 'pointer'
                                }}
                              >Remove</button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {/* Dropdown to add more */}
                    {(() => {
                      const excludeIds = new Set([selectedRestaurant?.id, ...newStaff.additionalRestaurantIds]);
                      const available = restaurants.filter(r => !excludeIds.has(r.id));
                      if (available.length === 0) return <p style={{ fontSize: '11px', color: '#9ca3af' }}>All restaurants assigned.</p>;
                      return (
                        <select
                          onChange={(e) => {
                            if (e.target.value) {
                              setNewStaff(prev => ({
                                ...prev,
                                additionalRestaurantIds: [...prev.additionalRestaurantIds, e.target.value]
                              }));
                              e.target.value = '';
                            }
                          }}
                          defaultValue=""
                          style={{
                            width: '100%', padding: '8px 12px', borderRadius: '8px', fontSize: '13px',
                            border: '1px solid #d1d5db', backgroundColor: '#fff', color: '#374151',
                            cursor: 'pointer'
                          }}
                        >
                          <option value="" disabled>+ Add restaurant access...</option>
                          {available.map(r => (
                            <option key={r.id} value={r.id}>{r.name}</option>
                          ))}
                        </select>
                      );
                    })()}
                  </div>
                </>
              )}

              {/* Footer Buttons */}
              <div style={{
                display: 'flex',
                gap: '10px',
                marginTop: 'auto',
                paddingTop: '16px',
                paddingBottom: isMobile ? '20px' : '4px',
                borderTop: '1px solid #f1f5f9',
                flexShrink: 0
              }}>
                <button
                  type="button"
                  onClick={() => setShowAddStaffModal(false)}
                  style={{
                    flex: 1,
                    backgroundColor: 'white',
                    color: '#374151',
                    padding: isMobile ? '14px 20px' : '11px 20px',
                    borderRadius: '12px',
                    fontWeight: '600',
                    fontSize: '14px',
                    border: '1.5px solid #e5e7eb',
                    cursor: 'pointer',
                    transition: 'all 0.15s'
                  }}
                  onMouseEnter={(e) => { e.target.style.backgroundColor = '#f9fafb'; }}
                  onMouseLeave={(e) => { e.target.style.backgroundColor = 'white'; }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={loading}
                  style={{
                    flex: 1.5,
                    background: loading ? '#fca5a5' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    padding: isMobile ? '14px 20px' : '11px 20px',
                    borderRadius: '12px',
                    fontWeight: '700',
                    fontSize: '14px',
                    border: 'none',
                    cursor: loading ? 'not-allowed' : 'pointer',
                    transition: 'all 0.15s',
                    boxShadow: loading ? 'none' : '0 4px 14px rgba(239,68,68,0.3)',
                    letterSpacing: '-0.01em'
                  }}
                >
                  {loading ? 'Adding...' : 'Add Staff Member'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Terminal PIN Modal */}
      {pinStaff && typeof document !== 'undefined' && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100001, padding: '16px' }}
          onClick={closePinModal}>
          <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: '400px', background: '#fff', borderRadius: '16px', padding: '22px', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
              <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#ede9fe', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaLock color="#7c3aed" size={15} /></div>
              <div>
                <div style={{ fontSize: '16px', fontWeight: 700, color: '#111827' }}>Terminal PIN</div>
                <div style={{ fontSize: '12px', color: '#6b7280' }}>{pinStaff.name || 'Staff'} · {getRoleInfo(pinStaff.role)?.label || pinStaff.role}</div>
              </div>
            </div>
            <p style={{ fontSize: '12px', color: '#6b7280', margin: '10px 0 14px' }}>
              This PIN unlocks the shared POS terminal so this staff&apos;s orders are attributed to them. 4–8 digits.
            </p>

            {pinResult ? (
              <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '14px', textAlign: 'center', marginBottom: '14px' }}>
                <div style={{ fontSize: '12px', color: '#15803d', fontWeight: 600 }}>New PIN — share securely</div>
                <div style={{ fontSize: '30px', fontWeight: 800, letterSpacing: '6px', color: '#065f46', margin: '6px 0' }}>{pinResult.pin}</div>
                <button type="button" onClick={() => copyToClipboard(pinResult.pin, 'pin', pinStaff.id)}
                  style={{ fontSize: '12px', fontWeight: 600, color: '#15803d', background: 'none', border: 'none', cursor: 'pointer' }}>Copy PIN</button>
              </div>
            ) : (
              <>
                <div style={{ display: 'flex', gap: '8px', marginBottom: '14px' }}>
                  {[{ k: 'set', l: 'Set PIN' }, { k: 'generate', l: 'Auto-generate' }, { k: 'disable', l: 'Disable' }].map(o => (
                    <button key={o.k} type="button" onClick={() => { setPinMode(o.k); setPinValue(''); }}
                      style={{ flex: 1, padding: '9px 4px', fontSize: '12px', fontWeight: 700, borderRadius: '9px', cursor: 'pointer',
                        border: pinMode === o.k ? '2px solid #7c3aed' : '1px solid #e5e7eb',
                        background: pinMode === o.k ? '#f5f3ff' : '#f9fafb',
                        color: pinMode === o.k ? '#6d28d9' : '#6b7280' }}>{o.l}</button>
                  ))}
                </div>

                {pinMode === 'set' && (
                  <input type="text" inputMode="numeric" value={pinValue} maxLength={8}
                    onChange={(e) => setPinValue(e.target.value.replace(/\D/g, '').slice(0, 8))}
                    placeholder="Enter 4–8 digit PIN" autoFocus
                    style={{ width: '100%', padding: '12px', fontSize: '18px', letterSpacing: '4px', textAlign: 'center', borderRadius: '10px', border: '1px solid #d1d5db', marginBottom: '14px' }} />
                )}
                {pinMode === 'generate' && (
                  <div style={{ fontSize: '12.5px', color: '#6b7280', background: '#f9fafb', border: '1px solid #eee', borderRadius: '10px', padding: '12px', marginBottom: '14px' }}>
                    A random 4-digit PIN will be generated and shown once. Share it with the staff.
                  </div>
                )}
                {pinMode === 'disable' && (
                  <div style={{ fontSize: '12.5px', color: '#b45309', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '10px', padding: '12px', marginBottom: '14px' }}>
                    This staff will no longer be able to unlock the terminal until a new PIN is set.
                  </div>
                )}
              </>
            )}

            <div style={{ display: 'flex', gap: '10px' }}>
              <button type="button" onClick={closePinModal}
                style={{ flex: 1, padding: '11px', fontSize: '14px', fontWeight: 700, borderRadius: '10px', border: '1px solid #e5e7eb', background: '#fff', color: '#374151', cursor: 'pointer' }}>
                {pinResult ? 'Done' : 'Cancel'}
              </button>
              {!pinResult && (
                <button type="button" onClick={savePin} disabled={pinBusy || (pinMode === 'set' && pinValue.length < 4)}
                  style={{ flex: 1, padding: '11px', fontSize: '14px', fontWeight: 800, borderRadius: '10px', border: 'none', cursor: pinBusy ? 'not-allowed' : 'pointer', color: '#fff',
                    background: pinMode === 'disable' ? '#dc2626' : '#7c3aed', opacity: (pinBusy || (pinMode === 'set' && pinValue.length < 4)) ? 0.6 : 1 }}>
                  {pinBusy ? 'Saving…' : pinMode === 'disable' ? 'Disable PIN' : pinMode === 'generate' ? 'Generate' : 'Save PIN'}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Reset Password Modal */}
      {showResetPasswordModal && staffForReset && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.6)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: '16px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '24px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            width: '100%',
            maxWidth: '480px',
            border: '1px solid #e5e7eb',
            overflow: 'hidden'
          }}>
            <div style={{
              padding: '24px',
              borderBottom: '1px solid #f3f4f6',
              background: 'linear-gradient(135deg, #e0f2fe, #f0f9ff)'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <h2 style={{ fontSize: '20px', fontWeight: 'bold', color: '#0c4a6e', margin: 0, display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <FaKey size={20} />
                  Reset Password
                </h2>
                <button
                  onClick={closeResetPasswordModal}
                  style={{
                    color: '#6b7280',
                    fontSize: '24px',
                    fontWeight: 'bold',
                    border: 'none',
                    backgroundColor: 'transparent',
                    cursor: 'pointer',
                    padding: '4px'
                  }}
                >
                  ×
                </button>
              </div>
              <p style={{ margin: '8px 0 0 0', fontSize: '14px', color: '#0369a1' }}>
                {staffForReset.name}
              </p>
            </div>

            <div style={{ padding: '24px' }}>
              {/* Mode tabs */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
                <button
                  type="button"
                  onClick={() => { setResetPasswordMode('generate'); setResetResult(null); }}
                  style={{
                    flex: 1,
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: resetPasswordMode === 'generate' ? '2px solid #0ea5e9' : '1px solid #e5e7eb',
                    backgroundColor: resetPasswordMode === 'generate' ? '#e0f2fe' : '#f9fafb',
                    color: resetPasswordMode === 'generate' ? '#0c4a6e' : '#6b7280',
                    fontWeight: '600',
                    fontSize: '14px',
                    cursor: 'pointer'
                  }}
                >
                  Generate temporary
                </button>
                <button
                  type="button"
                  onClick={() => { setResetPasswordMode('set'); setResetResult(null); }}
                  style={{
                    flex: 1,
                    padding: '10px 16px',
                    borderRadius: '10px',
                    border: resetPasswordMode === 'set' ? '2px solid #0ea5e9' : '1px solid #e5e7eb',
                    backgroundColor: resetPasswordMode === 'set' ? '#e0f2fe' : '#f9fafb',
                    color: resetPasswordMode === 'set' ? '#0c4a6e' : '#6b7280',
                    fontWeight: '600',
                    fontSize: '14px',
                    cursor: 'pointer'
                  }}
                >
                  Set new password
                </button>
              </div>

              {/* Optional username (both modes) */}
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>
                  Username (optional)
                </label>
                <input
                  type="text"
                  value={resetUsername}
                  onChange={(e) => setResetUsername(e.target.value)}
                  placeholder="e.g. john_doe — staff can log in with this or User ID"
                  style={{
                    width: '100%',
                    padding: '12px 16px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '14px',
                    boxSizing: 'border-box'
                  }}
                />
                <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>3–50 characters, letters, numbers and underscore only. Must be unique.</p>
              </div>

              {resetPasswordMode === 'generate' && (
                <>
                  <p style={{ fontSize: '14px', color: '#6b7280', marginBottom: '16px' }}>
                    Generate a temporary password for this staff. They can log in with it and change it in the app.
                  </p>
                  {resetResult ? (
                    <div style={{
                      backgroundColor: '#f0fdf4',
                      border: '1px solid #86efac',
                      borderRadius: '12px',
                      padding: '16px',
                      marginBottom: '16px'
                    }}>
                      <div style={{ marginBottom: '12px' }}>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#166534' }}>User ID</span>
                        <div style={{ fontSize: '15px', fontFamily: 'monospace', color: '#0c4a6e', marginTop: '4px' }}>
                          {resetResult.loginId}
                        </div>
                      </div>
                      {resetResult.username && (
                        <div style={{ marginBottom: '12px' }}>
                          <span style={{ fontSize: '12px', fontWeight: '600', color: '#166534' }}>Username</span>
                          <div style={{ fontSize: '15px', fontFamily: 'monospace', color: '#0c4a6e', marginTop: '4px' }}>
                            {resetResult.username}
                          </div>
                        </div>
                      )}
                      <div>
                        <span style={{ fontSize: '12px', fontWeight: '600', color: '#166534' }}>Temporary password</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                          <span style={{
                            fontSize: '15px',
                            fontFamily: 'monospace',
                            color: '#0c4a6e',
                            backgroundColor: '#dcfce7',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            flex: 1
                          }}>
                            {showResetTempPassword ? resetResult.temporaryPassword : '••••••••'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowResetTempPassword(prev => !prev)}
                            style={{
                              backgroundColor: '#6b7280',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                            title={showResetTempPassword ? 'Hide' : 'Show'}
                          >
                            {showResetTempPassword ? <FaEyeSlash size={14} /> : <FaEye size={14} />}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={handleGenerateTempPassword}
                    disabled={resetLoading}
                    style={{
                      width: '100%',
                      padding: '12px',
                      borderRadius: '12px',
                      border: 'none',
                      backgroundColor: '#0ea5e9',
                      color: 'white',
                      fontWeight: '600',
                      fontSize: '14px',
                      cursor: resetLoading ? 'not-allowed' : 'pointer',
                      opacity: resetLoading ? 0.7 : 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px'
                    }}
                  >
                    {resetLoading ? <><FaSpinner size={14} style={{ animation: 'spin 1s linear infinite' }} /> Generating...</> : <>Generate temporary password</>}
                  </button>
                </>
              )}

              {resetPasswordMode === 'set' && (
                <>
                  <p style={{ fontSize: '14px', color: '#6b7280', marginBottom: '16px' }}>
                    Set a new password for this staff. They will use it to log in.
                  </p>
                  <div style={{ marginBottom: '16px' }}>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>
                      New password
                    </label>
                    <div style={{ position: 'relative' }}>
                      <input
                        type={showResetTypedPassword ? 'text' : 'password'}
                        value={resetNewPassword}
                        onChange={(e) => setResetNewPassword(e.target.value)}
                        placeholder="Enter new password"
                        autoComplete="new-password"
                        style={{
                          width: '100%',
                          padding: '12px 44px 12px 16px',
                          border: '1px solid #e5e7eb',
                          borderRadius: '8px',
                          fontSize: '14px',
                          boxSizing: 'border-box'
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetTypedPassword(v => !v)}
                        title={showResetTypedPassword ? 'Hide password' : 'Show password'}
                        aria-label={showResetTypedPassword ? 'Hide password' : 'Show password'}
                        style={{ position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)', padding: '8px', border: 'none', background: 'transparent', color: '#6b7280', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                      >
                        {showResetTypedPassword ? <FaEyeSlash size={16} /> : <FaEye size={16} />}
                      </button>
                    </div>
                  </div>
                  <div style={{ marginBottom: '20px' }}>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: '600', color: '#374151', marginBottom: '8px' }}>
                      Confirm password
                    </label>
                    <div style={{ position: 'relative' }}>
                      <input
                        type={showResetTypedPassword ? 'text' : 'password'}
                        value={resetConfirmPassword}
                        onChange={(e) => setResetConfirmPassword(e.target.value)}
                        placeholder="Confirm new password"
                        autoComplete="new-password"
                        style={{
                          width: '100%',
                          padding: '12px 44px 12px 16px',
                          border: '1px solid #e5e7eb',
                          borderRadius: '8px',
                          fontSize: '14px',
                          boxSizing: 'border-box'
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => setShowResetTypedPassword(v => !v)}
                        title={showResetTypedPassword ? 'Hide password' : 'Show password'}
                        aria-label={showResetTypedPassword ? 'Hide password' : 'Show password'}
                        style={{ position: 'absolute', right: '6px', top: '50%', transform: 'translateY(-50%)', padding: '8px', border: 'none', background: 'transparent', color: '#6b7280', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                      >
                        {showResetTypedPassword ? <FaEyeSlash size={16} /> : <FaEye size={16} />}
                      </button>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleSetNewPassword}
                    disabled={resetLoading}
                    style={{
                      width: '100%',
                      padding: '12px',
                      borderRadius: '12px',
                      border: 'none',
                      backgroundColor: '#0ea5e9',
                      color: 'white',
                      fontWeight: '600',
                      fontSize: '14px',
                      cursor: resetLoading ? 'not-allowed' : 'pointer',
                      opacity: resetLoading ? 0.7 : 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px'
                    }}
                  >
                    {resetLoading ? <><FaSpinner size={14} style={{ animation: 'spin 1s linear infinite' }} /> Setting...</> : <>Set password</>}
                  </button>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Staff Detail Modal — only when Staff tab is active */}
      {showStaffActivity && selectedRestaurant && (
        <StaffActivityPanel
          restaurantId={selectedRestaurant.id}
          restaurantName={selectedRestaurant.name}
          onClose={() => setShowStaffActivity(false)}
        />
      )}
      {selectedStaff && activeTab === 'staff' && typeof document !== 'undefined' && createPortal(
        <div style={{
          position: 'fixed',
          inset: 0,
          backgroundColor: 'rgba(0,0,0,0.6)',
          display: 'flex',
          alignItems: isClient && isMobile ? 'flex-start' : 'center',
          justifyContent: 'center',
          zIndex: 10002,
          padding: isClient && isMobile ? '0' : '16px'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: isClient && isMobile ? '0' : '24px',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
            width: '100%',
            maxWidth: isClient && isMobile ? '100%' : '600px',
            height: isClient && isMobile ? '100%' : 'auto',
            maxHeight: isClient && isMobile ? '100%' : '90vh',
            overflowY: 'auto',
            border: isClient && isMobile ? 'none' : '1px solid #f1f5f9',
            display: 'flex',
            flexDirection: 'column'
          }}>
            <div style={{
              padding: isClient && isMobile ? '16px' : '24px',
              borderBottom: '1px solid #f3f4f6',
              background: 'linear-gradient(135deg, #f8fafc, #fef2f2)',
              position: 'sticky',
              top: 0,
              zIndex: 10
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: isClient && isMobile ? '8px' : '12px', minWidth: 0, flex: 1 }}>
                  <div style={{
                    width: isClient && isMobile ? '32px' : '40px',
                    height: isClient && isMobile ? '32px' : '40px',
                    backgroundColor: '#ef4444',
                    borderRadius: '12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0
                  }}>
                    <FaUsers color="white" size={isClient && isMobile ? 14 : 18} />
                  </div>
                  <h2 style={{
                    fontSize: isClient && isMobile ? '16px' : '24px',
                    fontWeight: 'bold',
                    color: '#1f2937',
                    margin: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}>
                    {isClient && isMobile ? selectedStaff.name : `Staff Details - ${selectedStaff.name}`}
                  </h2>
                </div>
                <button
                  onClick={() => { setEditingStaff(false); setSelectedStaff(null); }}
                  style={{
                    color: '#6b7280',
                    fontSize: '24px',
                    fontWeight: 'bold',
                    border: 'none',
                    backgroundColor: 'transparent',
                    cursor: 'pointer',
                    padding: '4px'
                  }}
                >
                  ×
                </button>
              </div>
            </div>
            
            <div style={{ padding: isClient && isMobile ? '16px' : '24px', flex: 1 }}>
              {/* Login Credentials - Full Width */}
              {(selectedStaff.loginId || selectedStaff.tempPassword) && (
                <div style={{
                  backgroundColor: '#f0f9ff',
                  padding: isClient && isMobile ? '14px' : '20px',
                  borderRadius: isClient && isMobile ? '12px' : '16px',
                  marginBottom: isClient && isMobile ? '16px' : '24px',
                  border: '1px solid #0ea5e9'
                }}>
                  <h3 style={{
                    fontWeight: '600',
                    color: '#0c4a6e',
                    marginBottom: isClient && isMobile ? '12px' : '16px',
                    fontSize: isClient && isMobile ? '15px' : '18px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <FaKey size={isClient && isMobile ? 14 : 16} />
                    Login Credentials
                  </h3>
                  <div style={{ display: 'grid', gridTemplateColumns: isClient && isMobile ? '1fr' : '1fr 1fr', gap: isClient && isMobile ? '14px' : '20px' }}>
                    {/* User ID */}
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                        <FaIdBadge style={{ color: '#0ea5e9', fontSize: '16px' }} />
                        <span style={{ fontSize: '14px', fontWeight: '600', color: '#0c4a6e' }}>User ID</span>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ 
                          fontSize: '16px', 
                          fontWeight: '700', 
                          color: '#0c4a6e',
                          backgroundColor: '#e0f2fe',
                          padding: '8px 12px',
                          borderRadius: '8px',
                          fontFamily: 'monospace',
                          flex: 1
                        }}>
                          {selectedStaff.loginId || 'N/A'}
                        </span>
                        {selectedStaff.loginId && (
                          <button
                            onClick={() => copyToClipboard(selectedStaff.loginId, 'userId', selectedStaff.id)}
                            style={{
                              backgroundColor: copiedCredentials[`${selectedStaff.id}_userId`] ? '#10b981' : '#0ea5e9',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontWeight: '600'
                            }}
                          >
                            <FaCopy size={12} />
                            {copiedCredentials[`${selectedStaff.id}_userId`] ? 'Copied!' : 'Copy'}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Username (if set) */}
                    {(selectedStaff.username) && (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                          <span style={{ fontSize: '14px', fontWeight: '600', color: '#0c4a6e' }}>Username</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ 
                            fontSize: '16px', 
                            fontWeight: '700', 
                            color: '#0c4a6e',
                            backgroundColor: '#e0f2fe',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            fontFamily: 'monospace',
                            flex: 1
                          }}>
                            {selectedStaff.username}
                          </span>
                          <button
                            onClick={() => copyToClipboard(selectedStaff.username, 'username', selectedStaff.id)}
                            style={{
                              backgroundColor: copiedCredentials[`${selectedStaff.id}_username`] ? '#10b981' : '#0ea5e9',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontWeight: '600'
                            }}
                          >
                            <FaCopy size={12} />
                            {copiedCredentials[`${selectedStaff.id}_username`] ? 'Copied!' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Password */}
                    {(selectedStaff.tempPassword || selectedStaff.password) && (
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                          <FaKey style={{ color: '#0ea5e9', fontSize: '16px' }} />
                          <span style={{ fontSize: '14px', fontWeight: '600', color: '#0c4a6e' }}>Password</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ 
                            fontSize: '16px', 
                            fontWeight: '700', 
                            color: '#0c4a6e',
                            backgroundColor: '#e0f2fe',
                            padding: '8px 12px',
                            borderRadius: '8px',
                            fontFamily: 'monospace',
                            flex: 1,
                            minWidth: '100px'
                          }}>
                            {showPassword[selectedStaff.id] 
                              ? (selectedStaff.tempPassword || selectedStaff.password || 'N/A')
                              : '••••••••'
                            }
                          </span>
                          <button
                            onClick={() => togglePasswordVisibility(selectedStaff.id)}
                            style={{
                              backgroundColor: '#6b7280',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontWeight: '600'
                            }}
                          >
                            {showPassword[selectedStaff.id] ? <FaEyeSlash size={12} /> : <FaEye size={12} />}
                            {showPassword[selectedStaff.id] ? 'Hide' : 'Show'}
                          </button>
                          <button
                            onClick={() => copyToClipboard(selectedStaff.tempPassword || selectedStaff.password, 'password', selectedStaff.id)}
                            style={{
                              backgroundColor: copiedCredentials[`${selectedStaff.id}_password`] ? '#10b981' : '#0ea5e9',
                              color: 'white',
                              border: 'none',
                              borderRadius: '8px',
                              padding: '8px 12px',
                              cursor: 'pointer',
                              fontSize: '12px',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              fontWeight: '600'
                            }}
                          >
                            <FaCopy size={12} />
                            {copiedCredentials[`${selectedStaff.id}_password`] ? 'Copied!' : 'Copy'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Staff Info */}
              <div style={{ display: 'grid', gridTemplateColumns: isClient && isMobile ? '1fr' : '1fr 1fr', gap: isClient && isMobile ? '12px' : '24px', marginBottom: isClient && isMobile ? '16px' : '24px' }}>
                <div style={{
                  backgroundColor: '#f8fafc',
                  padding: isClient && isMobile ? '12px' : '16px',
                  borderRadius: '12px',
                  border: '1px solid #f1f5f9'
                }}>
                  <h3 style={{ fontWeight: '600', color: '#1f2937', marginBottom: isClient && isMobile ? '8px' : '12px', fontSize: isClient && isMobile ? '14px' : '16px' }}>Personal Information</h3>
                  {editingStaff ? (
                    <div style={{ fontSize: '14px' }}>
                      <div style={{ marginBottom: '10px' }}>
                        <label style={{ display: 'block', fontWeight: '600', marginBottom: '4px', color: '#374151' }}>Name</label>
                        <input value={editStaffForm.name} onChange={e => setEditStaffForm(f => ({ ...f, name: e.target.value }))}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', outline: 'none' }}
                        />
                      </div>
                      <div style={{ marginBottom: '10px' }}>
                        <label style={{ display: 'block', fontWeight: '600', marginBottom: '4px', color: '#374151' }}>Phone</label>
                        <input value={editStaffForm.phone} onChange={e => setEditStaffForm(f => ({ ...f, phone: e.target.value }))}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', outline: 'none' }}
                        />
                      </div>
                      <div style={{ marginBottom: '10px' }}>
                        <label style={{ display: 'block', fontWeight: '600', marginBottom: '4px', color: '#374151' }}>Email</label>
                        <input value={editStaffForm.email} onChange={e => setEditStaffForm(f => ({ ...f, email: e.target.value }))}
                          style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', outline: 'none' }}
                          placeholder="Optional"
                        />
                      </div>
                      <div style={{ marginBottom: '10px' }}>
                        <label style={{ display: 'block', fontWeight: '600', marginBottom: '6px', color: '#374151' }}>Gender</label>
                        <StaffGenderPicker value={editStaffForm.gender || ''} onChange={(g) => setEditStaffForm(f => ({ ...f, gender: g }))} />
                      </div>
                      <div style={{ marginBottom: '4px' }}>
                        <label style={{ display: 'block', fontWeight: '600', marginBottom: '6px', color: '#374151' }}>Role</label>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {staffRoleOptions.map(role => {
                            // Only owner can assign admin role
                            if (role === 'admin' && currentUserRole !== 'owner') return null;
                            // Can only assign roles below your level
                            if (!canManageStaff(role) && !sameRole(role, editStaffForm.role)) return null;
                            const info = getRoleInfo(role);
                            const isSelected = sameRole(editStaffForm.role, role);
                            return (
                              <button key={role} type="button" onClick={() => {
                                // Changing the role used to silently replace this person's hand-set page
                                // access with the role defaults — even when clicking the role they already
                                // had. Same role → no change; a built-in role → ask; custom role → keep access.
                                if (sameRole(editStaffForm.role, role)) return;
                                const defaults = ROLE_DEFAULT_PAGE_ACCESS[role];
                                const reset = !!defaults && typeof window !== 'undefined' && window.confirm(
                                  `Change role to "${info.label || role}".\n\nAlso reset this person's page access to the ${info.label || role} defaults?\n\nOK = reset to defaults\nCancel = keep their current page access`);
                                setEditStaffForm(f => ({ ...f, role, ...(reset ? { pageAccess: JSON.parse(JSON.stringify(defaults)) } : {}) }));
                              }}
                                style={{
                                  padding: '6px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: '600',
                                  border: isSelected ? `2px solid ${info.color}` : '2px solid #e5e7eb',
                                  backgroundColor: isSelected ? info.bg : '#fff',
                                  color: isSelected ? info.color : '#6b7280',
                                  cursor: 'pointer', transition: 'all 0.15s'
                                }}
                              >
                                {info.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      {editStaffForm.role !== 'kitchen_display' && (
                <AlsoWorksAs value={editStaffForm.extraRoles || []} mainRole={editStaffForm.role} roleOptions={staffRoleOptions.filter(r => r !== 'kitchen_display')}
                        labelFor={(r) => getRoleInfo(r)?.label || r}
                        onChange={(extraRoles) => setEditStaffForm(f => ({ ...f, extraRoles }))} />
                )}
                      <div style={{ marginTop: '8px', fontSize: '13px', color: '#6b7280' }}>
                        <strong>Status:</strong> {getStatusInfo(selectedStaff.status || 'active').label}
                      </div>
                      {/* Delivery Partner Toggle */}
                      <div style={{ marginTop: '12px', display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <button
                          type="button"
                          onClick={() => setEditStaffForm(f => ({ ...f, isDeliveryPartner: !f.isDeliveryPartner }))}
                          style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 14px', borderRadius: '8px', border: editStaffForm.isDeliveryPartner ? '2px solid #10b981' : '2px solid #e5e7eb', backgroundColor: editStaffForm.isDeliveryPartner ? '#ecfdf5' : '#fff', cursor: 'pointer', transition: 'all 0.15s' }}
                        >
                          <FaTruck size={13} color={editStaffForm.isDeliveryPartner ? '#10b981' : '#9ca3af'} />
                          <span style={{ fontSize: '12px', fontWeight: '600', color: editStaffForm.isDeliveryPartner ? '#059669' : '#6b7280' }}>
                            Delivery Partner
                          </span>
                        </button>
                        <span style={{ fontSize: '11px', color: '#9ca3af' }}>
                          {editStaffForm.isDeliveryPartner ? 'Can receive delivery assignments' : 'Not a delivery partner'}
                        </span>
                      </div>

                      {editStaffForm.role === 'kitchen_display' && (
                        <KitchenDisplaySettings value={editStaffForm.kitchenDisplay}
                          onChange={(kitchenDisplay) => setEditStaffForm(f => ({ ...f, kitchenDisplay }))} />
                      )}

                      {/* Captain Assignment — Floors & Waiters */}
                      {editStaffForm.role === 'captain' && (
                        <div style={{ marginTop: '16px', padding: '14px', backgroundColor: '#faf5ff', borderRadius: '12px', border: '1px solid #e9d5ff' }}>
                          <h4 style={{ fontSize: '13px', fontWeight: '700', color: '#7e22ce', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <FaUserShield size={12} /> Captain Assignment
                          </h4>
                          {/* Assigned Floors */}
                          <div style={{ marginBottom: '12px' }}>
                            <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#581c87', marginBottom: '6px' }}>Assigned Floors</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              {(floors || []).map(floor => {
                                const isSelected = (editStaffForm.assignedFloorIds || []).includes(floor.id);
                                return (
                                  <button key={floor.id} type="button"
                                    onClick={() => setEditStaffForm(f => ({
                                      ...f,
                                      assignedFloorIds: isSelected
                                        ? (f.assignedFloorIds || []).filter(id => id !== floor.id)
                                        : [...(f.assignedFloorIds || []), floor.id]
                                    }))}
                                    style={{
                                      padding: '5px 10px', borderRadius: '6px', fontSize: '12px', fontWeight: '500',
                                      border: isSelected ? '2px solid #7e22ce' : '1px solid #d1d5db',
                                      backgroundColor: isSelected ? '#f3e8ff' : '#fff',
                                      color: isSelected ? '#7e22ce' : '#6b7280',
                                      cursor: 'pointer', transition: 'all 0.15s'
                                    }}
                                  >
                                    {floor.name || `Floor ${floor.id}`}
                                  </button>
                                );
                              })}
                              {(!floors || floors.length === 0) && (
                                <span style={{ fontSize: '12px', color: '#9ca3af' }}>No floors configured. Add floors in Tables tab first.</span>
                              )}
                            </div>
                          </div>
                          {/* Assigned Waiters */}
                          <div>
                            <label style={{ display: 'block', fontSize: '12px', fontWeight: '600', color: '#581c87', marginBottom: '6px' }}>Assigned Waiters</label>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              {(staff || []).filter(s => s.role === 'waiter' && s.id !== selectedStaff?.id).map(waiter => {
                                const isSelected = (editStaffForm.assignedWaiterIds || []).includes(waiter.id);
                                return (
                                  <button key={waiter.id} type="button"
                                    onClick={() => setEditStaffForm(f => ({
                                      ...f,
                                      assignedWaiterIds: isSelected
                                        ? (f.assignedWaiterIds || []).filter(id => id !== waiter.id)
                                        : [...(f.assignedWaiterIds || []), waiter.id]
                                    }))}
                                    style={{
                                      padding: '5px 10px', borderRadius: '6px', fontSize: '12px', fontWeight: '500',
                                      border: isSelected ? '2px solid #7e22ce' : '1px solid #d1d5db',
                                      backgroundColor: isSelected ? '#f3e8ff' : '#fff',
                                      color: isSelected ? '#7e22ce' : '#6b7280',
                                      cursor: 'pointer', transition: 'all 0.15s'
                                    }}
                                  >
                                    {waiter.name}
                                  </button>
                                );
                              })}
                              {(staff || []).filter(s => s.role === 'waiter').length === 0 && (
                                <span style={{ fontSize: '12px', color: '#9ca3af' }}>No waiters found. Create waiter staff first.</span>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ fontSize: '14px', lineHeight: '1.6' }}>
                      <div style={{ marginBottom: '8px' }}><strong>Name:</strong> {selectedStaff.name || 'N/A'}</div>
                      <div style={{ marginBottom: '8px' }}><strong>Phone:</strong> {selectedStaff.phone || 'N/A'}</div>
                      <div style={{ marginBottom: '8px' }}><strong>Email:</strong> {selectedStaff.email || 'N/A'}</div>
                      <div style={{ marginBottom: '8px' }}><strong>Gender:</strong> {staffGenderLabel(selectedStaff.gender) || 'Not set'}</div>
                      <div style={{ marginBottom: '8px' }}><strong>Role:</strong> {getRoleInfo(selectedStaff.role || 'employee').label}</div>
                      <div style={{ marginBottom: '8px' }}><strong>Status:</strong> {getStatusInfo(selectedStaff.status || 'active').label}</div>
                      {selectedStaff.isDeliveryPartner && (
                        <div style={{ marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <FaTruck size={12} color="#10b981" />
                          <span style={{ color: '#059669', fontWeight: '600' }}>Delivery Partner</span>
                        </div>
                      )}
                      {selectedStaff.role === 'captain' && (
                        <div style={{ marginTop: '8px', padding: '10px', backgroundColor: '#faf5ff', borderRadius: '8px', border: '1px solid #e9d5ff' }}>
                          <div style={{ fontSize: '12px', fontWeight: '600', color: '#7e22ce', marginBottom: '6px' }}>Captain Assignment</div>
                          <div style={{ marginBottom: '4px', fontSize: '13px' }}>
                            <strong>Floors:</strong> {(selectedStaff.assignedFloorIds || []).length > 0
                              ? (selectedStaff.assignedFloorIds || []).map(fId => (floors || []).find(f => f.id === fId)?.name || fId).join(', ')
                              : 'None assigned'}
                          </div>
                          <div style={{ fontSize: '13px' }}>
                            <strong>Waiters:</strong> {(selectedStaff.assignedWaiterIds || []).length > 0
                              ? (selectedStaff.assignedWaiterIds || []).map(wId => (staff || []).find(s => s.id === wId)?.name || wId).join(', ')
                              : 'None assigned'}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
                
                <StaffDocuments
                  staffId={selectedStaff.id}
                  initialDocuments={selectedStaff.documents}
                  canEdit={currentUserRole === 'owner' || currentUserRole === 'admin'}
                  isMobile={isClient && isMobile}
                />

                {/* HR profile: personal & emergency contact, health (confidential), experience — owner / admin only */}
                {(currentUserRole === 'owner' || currentUserRole === 'admin') && (
                  <>
                    <StaffIdDocuments key={`id-${selectedStaff.id}`} staffId={selectedStaff.id} isMobile={isClient && isMobile} />
                    <StaffProfile staffId={selectedStaff.id} canEdit isMobile={isClient && isMobile} />
                    <CashShortExtra
                      key={`cash-${selectedStaff.id}`}
                      restaurantId={selectedRestaurant?.id}
                      staffId={selectedStaff.id}
                      style={{ backgroundColor: '#f8fafc', padding: isClient && isMobile ? '12px' : '16px', borderRadius: '12px', border: '1px solid #f1f5f9' }}
                    />
                  </>
                )}

                <div style={{
                  backgroundColor: '#f8fafc',
                  padding: isClient && isMobile ? '12px' : '16px',
                  borderRadius: '12px',
                  border: '1px solid #f1f5f9'
                }}>
                  <h3 style={{ fontWeight: '600', color: '#1f2937', marginBottom: isClient && isMobile ? '8px' : '12px', fontSize: isClient && isMobile ? '14px' : '16px' }}>Work Information</h3>
                  <div style={{ fontSize: '14px', lineHeight: '1.6' }}>
                    <div style={{ marginBottom: '8px' }}><strong>Start Date:</strong> {formatDate(selectedStaff.startDate)}</div>
                    <div style={{ marginBottom: '8px' }}><strong>Last Login:</strong> {formatDateTime(selectedStaff.lastLogin)}</div>
                    {(() => {
                      const stats = getPerformanceStats(selectedStaff);
                      return (
                        <>
                          <div style={{ marginBottom: '8px' }}><strong>{stats.todayLabel}:</strong> {stats.todayValue}</div>
                          <div style={{ marginBottom: '8px' }}><strong>{stats.totalLabel}:</strong> {stats.totalValue}</div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>

              {/* Restaurant Access Section — owner/admin only */}
              {(currentUserRole === 'owner' || currentUserRole === 'admin') && (
                <div style={{
                  backgroundColor: '#f8fafc',
                  padding: isClient && isMobile ? '12px' : '16px',
                  borderRadius: '12px',
                  border: '1px solid #f1f5f9',
                  marginBottom: '16px'
                }}>
                  <h3 style={{ fontWeight: '600', color: '#1f2937', marginBottom: isClient && isMobile ? '8px' : '12px', fontSize: isClient && isMobile ? '14px' : '16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <FaStore size={14} style={{ color: '#6366f1' }} />
                    Restaurant Access
                  </h3>
                  {loadingStaffRestaurants ? (
                    <div style={{ fontSize: '13px', color: '#6b7280' }}>Loading...</div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '12px' }}>
                        {staffRestaurants.length === 0 ? (
                          <div style={{ fontSize: '13px', color: '#6b7280' }}>No restaurant assignments found</div>
                        ) : staffRestaurants.map(sr => (
                          <div key={sr.restaurantId || sr.id} style={{
                            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                            padding: '8px 12px', backgroundColor: '#fff', borderRadius: '8px',
                            border: '1px solid #e5e7eb'
                          }}>
                            <div>
                              <div style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>{sr.restaurantName || sr.name || 'Unknown'}</div>
                              {(sr.restaurantAddress || sr.address) && (
                                <div style={{ fontSize: '11px', color: '#6b7280' }}>{sr.restaurantAddress || sr.address}</div>
                              )}
                            </div>
                            <button
                              onClick={() => handleRemoveStaffRestaurant(sr.restaurantId || sr.id)}
                              disabled={staffRestaurants.length <= 1}
                              style={{
                                padding: '4px 10px', borderRadius: '6px', fontSize: '11px', fontWeight: 600,
                                border: '1px solid #fecaca', backgroundColor: '#fef2f2', color: '#dc2626',
                                cursor: staffRestaurants.length <= 1 ? 'not-allowed' : 'pointer',
                                opacity: staffRestaurants.length <= 1 ? 0.4 : 1
                              }}
                            >Remove</button>
                          </div>
                        ))}
                      </div>
                      {/* Add restaurant dropdown — show restaurants not yet assigned */}
                      {(() => {
                        const assignedIds = new Set(staffRestaurants.map(sr => sr.restaurantId || sr.id));
                        const availableToAdd = restaurants.filter(r => !assignedIds.has(r.id));
                        if (availableToAdd.length === 0) return null;
                        return (
                          <select
                            onChange={(e) => { if (e.target.value) { handleAddStaffRestaurant(e.target.value); e.target.value = ''; } }}
                            defaultValue=""
                            style={{
                              width: '100%', padding: '8px 12px', borderRadius: '8px', fontSize: '13px',
                              border: '1px solid #d1d5db', backgroundColor: '#fff', color: '#374151',
                              cursor: 'pointer'
                            }}
                          >
                            <option value="" disabled>+ Add restaurant access...</option>
                            {availableToAdd.map(r => (
                              <option key={r.id} value={r.id}>{r.name}</option>
                            ))}
                          </select>
                        );
                      })()}
                    </>
                  )}
                </div>
              )}

              {/* Page Access Permissions — editable in edit mode, read-only otherwise */}
              {editingStaff ? (
                editStaffForm.role === 'admin' ? (
                  <div style={{
                    backgroundColor: '#eff6ff',
                    padding: '14px 16px',
                    borderRadius: '12px',
                    border: '1px solid #bfdbfe',
                    marginBottom: '16px',
                    fontSize: '13px',
                    color: '#1e40af',
                    fontWeight: '500',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px'
                  }}>
                    <FaShieldAlt size={14} />
                    Admin role has full access (same as owner). Permissions are not customizable.
                  </div>
                ) : (
                  <div style={{ marginBottom: '16px' }}>
                    <div style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      marginBottom: '12px'
                    }}>
                      <FaShieldAlt size={14} style={{ color: '#166534' }} />
                      <h3 style={{ fontWeight: '600', color: '#1f2937', fontSize: isClient && isMobile ? '14px' : '16px', margin: 0 }}>Page Access Permissions</h3>
                    </div>
                    {selectedRestaurant?.rolesV2 === true && (
                      <div role="note" style={{ background: '#eef2ff', border: '1px solid #c7d2fe', color: '#3730a3', borderRadius: '10px', padding: '10px 12px', fontSize: '12.5px', marginBottom: '12px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                        <span style={{ flex: 1, minWidth: '200px' }}>Roles are on: this person gets their role’s access. Changes here are saved as personal exceptions for this person only.</span>
                        {(currentUserRole === 'owner' || currentUserRole === 'admin') && (
                          <button type="button" onClick={() => { setEditingStaff(false); setSelectedStaff(null); setActiveTab('roles'); }}
                            style={{ padding: '6px 12px', borderRadius: '8px', border: 'none', background: '#4f46e5', color: '#fff', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>Open Roles</button>
                        )}
                      </div>
                    )}

                    {/* Search dropdown */}
                    <div ref={editPermDropdownRef} style={{ position: 'relative', marginBottom: '12px' }}>
                      <div style={{ position: 'relative' }}>
                        <FaSearch size={12} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af' }} />
                        <input
                          type="text"
                          placeholder="Search permissions..."
                          value={editPermSearch}
                          onChange={(e) => { setEditPermSearch(e.target.value); setEditPermDropdownOpen(true); }}
                          onFocus={() => setEditPermDropdownOpen(true)}
                          style={{
                            width: '100%', padding: '10px 12px 10px 34px', fontSize: '13px',
                            border: '1.5px solid #e5e7eb', borderRadius: '10px', outline: 'none',
                            backgroundColor: 'white', boxSizing: 'border-box',
                            transition: 'border-color 0.15s'
                          }}
                          onKeyDown={(e) => { if (e.key === 'Escape') setEditPermDropdownOpen(false); }}
                        />
                      </div>
                      {editPermDropdownOpen && (
                        <div style={{
                          position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
                          backgroundColor: 'white', border: '1.5px solid #e5e7eb', borderRadius: '10px',
                          marginTop: '4px', maxHeight: '260px', overflowY: 'auto',
                          boxShadow: '0 8px 24px rgba(0,0,0,0.12)'
                        }}>
                          {['main', 'more', 'staff'].map(category => {
                            const items = PAGE_ACCESS_CONFIG.filter(p =>
                              p.category === category &&
                              p.label.toLowerCase().includes(editPermSearch.toLowerCase())
                            );
                            if (items.length === 0) return null;
                            return (
                              <div key={category}>
                                <div style={{
                                  fontSize: '10px', fontWeight: '700', color: '#9ca3af',
                                  textTransform: 'uppercase', letterSpacing: '0.06em',
                                  padding: '8px 14px 4px', userSelect: 'none'
                                }}>
                                  {category === 'main' ? 'Main Pages' : category === 'more' ? 'More Pages' : 'Staff management'}{category === 'staff' && <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: '11px', color: '#6b7280', marginTop: '2px', lineHeight: 1.4 }}>Let this person run one of these like a manager. Owners and managers already have them.</div>}{category === 'more' && <div style={{ textTransform: 'none', letterSpacing: 0, fontWeight: 500, fontSize: '11px', color: '#6b7280', marginTop: '2px', lineHeight: 1.4 }}>Their own meetings, shifts &amp; leave, event calendar, repairs and suggestions are always in their More menu — no tick needed. Tick these only to open the owner&apos;s pages.</div>}
                                </div>
                                {items.map(({ key, label }) => {
                                  const hasGranular = !!FEATURE_OPS[key];
                                  const isEnabled = hasGranular
                                    ? (typeof editStaffForm.pageAccess[key] === 'object'
                                      ? Object.values(editStaffForm.pageAccess[key]).some(Boolean)
                                      : !!editStaffForm.pageAccess[key])
                                    : !!editStaffForm.pageAccess[key];
                                  return (
                                    <div
                                      key={key}
                                      onClick={() => {
                                        if (hasGranular) {
                                          const ops = FEATURE_OPS[key];
                                          const allEnabled = {};
                                          ops.forEach(op => allEnabled[op] = true);
                                          setEditStaffForm(f => ({
                                            ...f,
                                            pageAccess: { ...f.pageAccess, [key]: isEnabled ? false : allEnabled }
                                          }));
                                        } else {
                                          setEditStaffForm(f => ({
                                            ...f,
                                            pageAccess: { ...f.pageAccess, [key]: !isEnabled }
                                          }));
                                        }
                                      }}
                                      style={{
                                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                                        padding: '9px 14px', cursor: 'pointer',
                                        backgroundColor: isEnabled ? '#f0fdf4' : 'transparent',
                                        transition: 'background-color 0.1s'
                                      }}
                                      onMouseEnter={(e) => { if (!isEnabled) e.currentTarget.style.backgroundColor = '#f9fafb'; }}
                                      onMouseLeave={(e) => { if (!isEnabled) e.currentTarget.style.backgroundColor = 'transparent'; else e.currentTarget.style.backgroundColor = '#f0fdf4'; }}
                                    >
                                      <span style={{ fontSize: '13px', fontWeight: '500', color: '#374151' }}>{label}</span>
                                      {isEnabled && <FaCheck size={12} style={{ color: '#22c55e' }} />}
                                    </div>
                                  );
                                })}
                              </div>
                            );
                          })}
                          {PAGE_ACCESS_CONFIG.filter(p => p.label.toLowerCase().includes(editPermSearch.toLowerCase())).length === 0 && (
                            <div style={{ padding: '16px', textAlign: 'center', fontSize: '13px', color: '#9ca3af' }}>No matching permissions</div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Enabled permission chips */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '12px' }}>
                      {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                        const hasGranular = !!FEATURE_OPS[key];
                        return hasGranular
                          ? (typeof editStaffForm.pageAccess[key] === 'object'
                            ? Object.values(editStaffForm.pageAccess[key]).some(Boolean)
                            : !!editStaffForm.pageAccess[key])
                          : !!editStaffForm.pageAccess[key];
                      }).map(({ key, label }) => (
                        <span key={key} style={{
                          display: 'inline-flex', alignItems: 'center', gap: '6px',
                          padding: '5px 12px', borderRadius: '20px',
                          backgroundColor: '#dcfce7', border: '1px solid #bbf7d0',
                          fontSize: '12px', fontWeight: '500', color: '#166534'
                        }}>
                          {label}
                          <FaTimes
                            size={10}
                            style={{ cursor: 'pointer', color: '#16a34a' }}
                            onClick={() => {
                              setEditStaffForm(f => ({
                                ...f,
                                pageAccess: { ...f.pageAccess, [key]: false }
                              }));
                            }}
                          />
                        </span>
                      ))}
                      {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                        const hasGranular = !!FEATURE_OPS[key];
                        return hasGranular
                          ? (typeof editStaffForm.pageAccess[key] === 'object'
                            ? Object.values(editStaffForm.pageAccess[key]).some(Boolean)
                            : !!editStaffForm.pageAccess[key])
                          : !!editStaffForm.pageAccess[key];
                      }).length === 0 && (
                        <span style={{ fontSize: '12px', color: '#9ca3af', fontStyle: 'italic' }}>No permissions selected. Use the search above to add.</span>
                      )}
                    </div>

                    {/* Granular sub-operations for features with FEATURE_OPS */}
                    {PAGE_ACCESS_CONFIG.filter(({ key }) => {
                      return !!FEATURE_OPS[key] && typeof editStaffForm.pageAccess[key] === 'object' && Object.values(editStaffForm.pageAccess[key]).some(Boolean);
                    }).map(({ key, label }) => (
                      <div key={key} style={{
                        marginBottom: '10px', padding: '10px 12px',
                        backgroundColor: '#f0fdf4', borderRadius: '10px',
                        border: '1px solid #dcfce7'
                      }}>
                        <div style={{ fontSize: '12px', fontWeight: '600', color: '#166534', marginBottom: '8px' }}>
                          {label} operations
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                          {FEATURE_OPS[key].map(op => {
                            const isOn = !!editStaffForm.pageAccess[key]?.[op];
                            return (
                              <span
                                key={op}
                                onClick={() => {
                                  const updated = { ...editStaffForm.pageAccess[key], [op]: !isOn };
                                  const anyChecked = Object.values(updated).some(Boolean);
                                  setEditStaffForm(f => ({
                                    ...f,
                                    pageAccess: { ...f.pageAccess, [key]: anyChecked ? updated : false }
                                  }));
                                }}
                                style={{
                                  display: 'inline-flex', alignItems: 'center', gap: '4px',
                                  padding: '4px 10px', borderRadius: '20px', cursor: 'pointer',
                                  fontSize: '11px', fontWeight: '500', userSelect: 'none',
                                  backgroundColor: isOn ? '#dcfce7' : '#f3f4f6',
                                  color: isOn ? '#166534' : '#6b7280',
                                  border: `1px solid ${isOn ? '#86efac' : '#e5e7eb'}`,
                                  transition: 'all 0.15s'
                                }}
                              >
                                {isOn && <FaCheck size={8} />}
                                {key === 'admin' ? (ADMIN_TAB_LABELS[op] || op) : (OP_LABELS[op] || op)}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    <p style={{ fontSize: '12px', color: '#6b7280', margin: '0' }}>
                      Toggle features and granular operations this staff member can access.
                    </p>
                  </div>
                )
              ) : null}
            </div>

            <div style={{
              padding: isClient && isMobile ? '16px' : '24px',
              backgroundColor: '#f8fafc',
              display: 'flex',
              gap: '12px',
              borderTop: '1px solid #fef2f2',
              position: 'sticky',
              bottom: 0,
              zIndex: 10
            }}>
              {editingStaff ? (
                <>
                  <button
                    onClick={() => setEditingStaff(false)}
                    style={{
                      flex: 1,
                      backgroundColor: '#6b7280',
                      color: 'white',
                      padding: '12px 20px',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '14px',
                      border: 'none',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    onClick={handleSaveStaffEdit}
                    disabled={editStaffSaving}
                    style={{
                      flex: 1,
                      background: editStaffSaving ? '#9ca3af' : 'linear-gradient(135deg, #10b981, #059669)',
                      color: 'white',
                      padding: '12px 20px',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '14px',
                      border: 'none',
                      cursor: editStaffSaving ? 'not-allowed' : 'pointer',
                      transition: 'all 0.2s',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px'
                    }}
                  >
                    {editStaffSaving ? 'Saving...' : 'Save Changes'}
                  </button>
                </>
              ) : (
                <>
                  <button
                    onClick={() => { setEditingStaff(false); setSelectedStaff(null); }}
                    style={{
                      flex: 1,
                      backgroundColor: '#6b7280',
                      color: 'white',
                      padding: '12px 20px',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '14px',
                      border: 'none',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    Close
                  </button>
                  {canManageStaff(selectedStaff.role) && (
                    <button
                      onClick={handleEditStaff}
                      style={{
                        flex: 1,
                        background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                        color: 'white',
                        padding: '12px 20px',
                        borderRadius: '12px',
                        fontWeight: '600',
                        fontSize: '14px',
                        border: 'none',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px'
                      }}
                    >
                      <FaEdit size={14} />
                      Edit Details
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Global shimmer skeleton for all settings tabs while restaurants load */}
      {loading && restaurants.length === 0 && !['restaurants', 'staff'].includes(activeTab) && (
        <div style={{ backgroundColor: 'white', borderRadius: '16px', boxShadow: '0 1px 3px rgba(0,0,0,0.04)', padding: '24px', border: '1px solid #f1f5f9' }}>
          <AdminTabSkeleton variant={activeTab === 'settings' || activeTab === 'tax' ? 'two-panel' : 'single'} />
        </div>
      )}

      {/* Settings: Language + Default Restaurant + Dashboard Customization */}
      {activeTab === 'settings' && !(loading && restaurants.length === 0) && (
        <div style={{
          display: 'grid',
          gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr',
          gap: isMobile ? '16px' : '24px',
          alignItems: 'start'
        }}>
          {/* LEFT COLUMN — General Settings (Language + Default Restaurant merged) */}
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            padding: isMobile ? '16px' : '24px',
            border: '1px solid #f1f5f9'
          }}>
            {/* Card Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '24px' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FaSlidersH size={17} color="white" />
              </div>
              <div>
                <h2 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', margin: 0 }}>General Settings</h2>
                <p style={{ color: '#6b7280', margin: '2px 0 0 0', fontSize: '13px' }}>Language, default restaurant & booking types</p>
              </div>
            </div>

            {/* Language Section */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                <FaGlobe size={14} color="#3b82f6" />
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>Language</span>
                <span style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 400 }}>App display language</span>
              </div>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {getAvailableLanguages().map((lang) => {
                  const isSelected = currentLang === lang.code;
                  return (
                    <button
                      key={lang.code}
                      onClick={() => setCurrentLang(lang.code)}
                      style={{
                        padding: '8px 16px',
                        borderRadius: '20px',
                        fontWeight: isSelected ? 600 : 500,
                        fontSize: '13px',
                        border: 'none',
                        background: isSelected ? '#3b82f6' : '#f1f5f9',
                        color: isSelected ? 'white' : '#374151',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: isSelected ? '0 2px 8px rgba(59,130,246,0.3)' : 'none'
                      }}
                    >
                      {lang.nativeName}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Divider */}
            <div style={{ height: '1px', background: '#f1f5f9', margin: '0 0 24px 0' }} />

            {/* Default Restaurant Section */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                <FaStore size={13} color="#1e293b" />
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>Default Restaurant</span>
                <span style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 400 }}>Active across all pages</span>
              </div>
              {restaurants.length === 0 ? (
                <p style={{ color: '#6b7280', fontSize: '13px' }}>No restaurants yet. Add one from the Restaurants tab.</p>
              ) : (
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {restaurants.map(function(restaurant) {
                    var isSelected = selectedRestaurant?.id === restaurant.id;
                    return (
                      <button
                        key={restaurant.id}
                        onClick={function() {
                          setSelectedRestaurant(restaurant);
                          loadPosSettingsFrom(restaurant.posSettings);
                          setBusinessType(restaurant.businessType || 'restaurant');
                        }}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '20px',
                          fontWeight: isSelected ? 600 : 500,
                          fontSize: '13px',
                          border: 'none',
                          background: isSelected ? '#111827' : '#f1f5f9',
                          color: isSelected ? 'white' : '#374151',
                          cursor: 'pointer',
                          transition: 'all 0.2s',
                          boxShadow: isSelected ? '0 2px 8px rgba(17,24,39,0.2)' : 'none',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <FaStore size={11} />
                        {restaurant.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Divider */}
            <div style={{ height: '1px', background: '#f1f5f9', margin: '0 0 24px 0' }} />

            {/* Booking Types Section */}
            <div style={{ marginBottom: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                <FaCalendarCheck size={13} color="#ef4444" />
                <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>Booking Types</span>
                <span style={{ fontSize: '11px', color: '#9ca3af', fontWeight: 400 }}>Enable or disable for this restaurant</span>
              </div>
              <p style={{ fontSize: '11px', color: '#9ca3af', margin: '0 0 12px 22px' }}>At least one type must remain enabled</p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {[
                  { key: 'enableCatering', label: 'Catering', desc: 'Event catering with custom menus', icon: FaConciergeBell, color: '#f59e0b' },
                  { key: 'enableAdvanceOrder', label: 'Advance Order', desc: 'Pre-orders for pickup or delivery', icon: FaClipboardList, color: '#3b82f6' },
                  { key: 'enableVenueBooking', label: 'Venue / Hall Booking', desc: 'Reserve venues or banquet halls', icon: FaDoorOpen, color: '#8b5cf6' },
                ].map(function(item) {
                  var enabled = bookingSettings[item.key] !== false;
                  var Icon = item.icon;
                  return (
                    <div
                      key={item.key}
                      onClick={function() {
                        var updated = { ...bookingSettings, [item.key]: !enabled };
                        if (!updated.enableCatering && !updated.enableAdvanceOrder && !updated.enableVenueBooking) return;
                        setBookingSettings(updated);
                        if (selectedRestaurant?.id) {
                          setBookingSettingsSaving(true);
                          apiClient.updateRestaurant(selectedRestaurant.id, { bookingSettings: updated }).catch(function(err) {
                            console.error('Failed to save booking settings:', err);
                          }).finally(function() { setBookingSettingsSaving(false); });
                        }
                      }}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '10px 12px', borderRadius: '10px', cursor: 'pointer',
                        border: enabled ? '1px solid ' + item.color + '30' : '1px solid #f1f5f9',
                        background: enabled ? item.color + '08' : '#fafafa',
                        transition: 'all 0.2s'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <div style={{
                          width: '32px', height: '32px', borderRadius: '8px',
                          background: enabled ? item.color + '18' : '#f1f5f9',
                          display: 'flex', alignItems: 'center', justifyContent: 'center'
                        }}>
                          <Icon size={14} style={{ color: enabled ? item.color : '#d1d5db' }} />
                        </div>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: '600', color: enabled ? '#1f2937' : '#9ca3af' }}>{item.label}</div>
                          <div style={{ fontSize: '11px', color: enabled ? '#6b7280' : '#d1d5db' }}>{item.desc}</div>
                        </div>
                      </div>
                      {enabled ? (
                        <FaToggleOn size={22} style={{ color: item.color, flexShrink: 0 }} />
                      ) : (
                        <FaToggleOff size={22} style={{ color: '#d1d5db', flexShrink: 0 }} />
                      )}
                    </div>
                  );
                })}
              </div>
              {bookingSettingsSaving && <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '6px', textAlign: 'center' }}>Saving...</div>}
            </div>

            {/* Save Button */}
            <button
              disabled={generalSaving}
              onClick={async function() {
                setGeneralSaving(true);
                try {
                  // 1. Save preferences to backend (persists across logins)
                  await apiClient.updateUserPreferences({
                    defaultRestaurantId: selectedRestaurant?.id || null,
                    language: currentLang,
                  });

                  // 2. Apply language locally
                  setLanguage(currentLang);

                  // 3. Update localStorage (used by all pages on load)
                  if (selectedRestaurant) {
                    localStorage.setItem('selectedRestaurantId', selectedRestaurant.id);
                    localStorage.setItem('selectedRestaurant', JSON.stringify(selectedRestaurant));
                    // Also update user object in localStorage with defaultRestaurantId
                    try {
                      var userData = JSON.parse(localStorage.getItem('user') || '{}');
                      userData.defaultRestaurantId = selectedRestaurant.id;
                      localStorage.setItem('user', JSON.stringify(userData));
                    } catch (e) {}
                  }

                  // 4. Dispatch event — Sidebar/Layout update instantly, other pages read localStorage on mount
                  window.dispatchEvent(new CustomEvent('restaurantChanged', {
                    detail: { restaurant: selectedRestaurant, restaurantId: selectedRestaurant?.id }
                  }));

                  // 5. Toast notification
                  showSuccess('Settings saved successfully!');
                } catch (err) {
                  console.error('Failed to save preferences:', err);
                  showError('Failed to save. Please try again.');
                } finally {
                  setGeneralSaving(false);
                }
              }}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                fontWeight: '600',
                fontSize: '14px',
                border: 'none',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: 'white',
                cursor: generalSaving ? 'not-allowed' : 'pointer',
                opacity: generalSaving ? 0.7 : 1,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'all 0.2s',
                boxShadow: '0 2px 8px rgba(239,68,68,0.3)'
              }}
            >
              {generalSaving ? <FaSpinner size={13} className="spin" /> : <FaSave size={13} />}
              {generalSaving ? 'Saving...' : 'Save & Apply'}
            </button>
          </div>

          {/* RIGHT COLUMN — Dashboard Customization */}
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            padding: isMobile ? '16px' : '24px',
            border: '1px solid #f1f5f9'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{
                width: '40px',
                height: '40px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FaSlidersH size={16} color="white" />
              </div>
              <div style={{ flex: 1 }}>
                <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#111827', margin: 0 }}>Dashboard Customization</h2>
                <p style={{ color: '#6b7280', margin: '2px 0 0 0', fontSize: '13px' }}>Billing buttons, fields & payments</p>
              </div>
              <button
                type="button"
                disabled={posSettingsSaving || !selectedRestaurant}
                onClick={handleSaveDashboardSettings}
                style={{
                  padding: '8px 16px',
                  borderRadius: '8px',
                  fontWeight: '600',
                  fontSize: '13px',
                  border: 'none',
                  background: posSettingsSaving ? '#e5e7eb' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                  color: posSettingsSaving ? '#9ca3af' : 'white',
                  cursor: posSettingsSaving ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  boxShadow: posSettingsSaving ? 'none' : '0 2px 8px rgba(239,68,68,0.25)',
                  transition: 'all 0.2s',
                  flexShrink: 0
                }}
              >
                {posSettingsSaving ? <FaSpinner className="animate-spin" size={12} /> : <FaSave size={12} />}
                {posSettingsSaving ? 'Saving...' : 'Save'}
              </button>
            </div>

            {/* Business Type Selector */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px', display: 'block' }}>
                Business Type
              </label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {[
                  { id: 'restaurant', label: 'Restaurant' },
                  { id: 'cafe', label: 'Cafe' },
                  { id: 'bar', label: 'Bar / Pub' },
                  { id: 'bakery', label: 'Bakery' },
                  { id: 'ice_cream', label: 'Ice Cream' },
                  { id: 'qsr', label: 'QSR' },
                ].map((type) => (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => {
                      setBusinessType(type.id);
                      // Pre-fill posSettings defaults based on type
                      const defaults = { defaultOrderType: 'dine-in', defaultPaymentMethod: 'cash' };
                      let preset = { ...defaults };
                      if (type.id === 'cafe') preset = { ...defaults, defaultOrderType: 'takeaway', hideTableField: true };
                      else if (type.id === 'bakery') preset = { ...defaults, defaultOrderType: 'takeaway', hideTableField: true, hidePlaceOrder: true };
                      else if (type.id === 'ice_cream') preset = { ...defaults, defaultOrderType: 'takeaway', hideTableField: true, hidePlaceOrder: true };
                      else if (type.id === 'qsr') preset = { ...defaults, defaultOrderType: 'takeaway', hideTableField: true, hidePlaceOrder: true };
                      setPosSettings(prev => ({ ...prev, ...preset }));
                    }}
                    style={{
                      padding: '8px 16px',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 500,
                      border: businessType === type.id ? '1px solid #111827' : '1px solid #e5e7eb',
                      background: businessType === type.id ? '#111827' : 'white',
                      color: businessType === type.id ? 'white' : '#374151',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    {type.label}
                  </button>
                ))}
              </div>
              <p style={{ fontSize: '11px', color: '#9ca3af', margin: '6px 0 0 0' }}>
                Selecting a type pre-fills the settings below. You can still override individually.
              </p>
            </div>

            {/* Order Types */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Order Types
              </label>

              {(() => {
                const types = Array.isArray(posSettings.orderTypes)
                  ? posSettings.orderTypes
                  : [
                      { id: 'dine-in', label: 'Dine-in', enabled: true, builtIn: true },
                      { id: 'takeaway', label: 'Takeaway', enabled: true, builtIn: true },
                      { id: 'delivery', label: 'Delivery', enabled: true, builtIn: true },
                    ];
                const builtInIds = ['dine-in', 'takeaway', 'delivery'];
                const enabledCount = types.filter(t => t.enabled).length;
                return types.map((ot) => {
                  const isBuiltIn = builtInIds.includes(ot.id) || ot.builtIn;
                  const isLastEnabled = ot.enabled && enabledCount <= 1;
                  return (
                    <div key={ot.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                      <button
                        type="button"
                        onClick={() => {
                          if (isLastEnabled) return;
                          setPosSettings(prev => {
                            const list = (Array.isArray(prev.orderTypes) ? prev.orderTypes : [
                              { id: 'dine-in', label: 'Dine-in', enabled: true, builtIn: true },
                              { id: 'takeaway', label: 'Takeaway', enabled: true, builtIn: true },
                              { id: 'delivery', label: 'Delivery', enabled: true, builtIn: true },
                            ]).map(t => t.id === ot.id ? { ...t, enabled: !t.enabled } : t);
                            const updates = { ...prev, orderTypes: list };
                            if (!list.find(t => t.id === ot.id)?.enabled && prev.defaultOrderType === ot.id) {
                              updates.defaultOrderType = list.find(t => t.enabled)?.id || 'dine-in';
                            }
                            return updates;
                          });
                        }}
                        style={{ background: 'none', border: 'none', cursor: isLastEnabled ? 'not-allowed' : 'pointer', padding: 0, lineHeight: 1 }}
                      >
                        {ot.enabled ? <FaToggleOn size={28} color="#ef4444" /> : <FaToggleOff size={28} color="#d1d5db" />}
                      </button>
                      <span style={{ fontSize: '13px', color: '#374151' }}>{ot.label}</span>
                      {isLastEnabled && <span style={{ fontSize: '11px', color: '#9ca3af' }}>(must keep at least one)</span>}
                      {!isBuiltIn && (() => {
                        const rule = otPricing ? ruleForOrderType(otPricing.rules, ot) : null;
                        const own = !!(otPricing?.enabled && rule && rule.isActive !== false);
                        const isArea = !!(rule && (rule.tableMappings || []).length);
                        return (
                          <button type="button" disabled={!otPricing || otPricing.error || otPricingBusy === ot.id || isArea}
                            title={isArea ? 'This name is a dine-in area in Pricing Rules' : 'Different item prices for this order type (set per item in Menu)'}
                            onClick={() => setOwnPrices(ot, !own)}
                            style={{ marginLeft: 'auto', padding: '3px 10px', borderRadius: 999, fontSize: '11px', fontWeight: 700, cursor: otPricing && !isArea ? 'pointer' : 'default',
                              border: `1px solid ${own ? '#16a34a' : '#e5e7eb'}`, background: own ? '#f0fdf4' : '#fff', color: own ? '#15803d' : '#6b7280' }}>
                            {otPricingBusy === ot.id ? 'Saving…' : own ? '✓ Own prices' : 'Own prices: off'}
                          </button>
                        );
                      })()}
                      {!isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => {
                            // its own prices are switched off (kept — they come back if added again)
                            const r = otPricing ? ruleForOrderType(otPricing.rules, ot) : null;
                            if (r && r.isActive !== false && !(r.tableMappings || []).length) setOwnPrices(ot, false);
                            setPosSettings(prev => {
                              const list = (Array.isArray(prev.orderTypes) ? prev.orderTypes : []).filter(t => t.id !== ot.id);
                              const updates = { ...prev, orderTypes: list };
                              if (prev.defaultOrderType === ot.id) updates.defaultOrderType = list.find(t => t.enabled)?.id || 'dine-in';
                              return updates;
                            });
                          }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: '#ef4444' }}
                        >
                          <FaTrash size={12} />
                        </button>
                      )}
                    </div>
                  );
                });
              })()}

              {/* Add custom order type */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
                <input
                  type="text"
                  placeholder="Add type (e.g. Room Service)"
                  id="newOrderTypeInput"
                  style={{
                    flex: 1, padding: '6px 10px', border: '1px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '12px', backgroundColor: '#fafafa'
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (addCustomOrderType(e.target.value)) e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const input = document.getElementById('newOrderTypeInput');
                    if (addCustomOrderType(input?.value) && input) input.value = '';
                  }}
                  style={{
                    padding: '6px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: '600',
                    border: '1px solid #e5e7eb', background: 'white', color: '#374151', cursor: 'pointer'
                  }}
                >
                  + Add
                </button>
              </div>

              <div style={{ fontSize: '11.5px', color: '#6b7280', margin: '-8px 0 14px' }}>
                <b>Own prices</b> — tap it on an order type (e.g. GLOVO, UBER) to give it its own item prices; then set them in <b>Menu → Edit item → Channel Prices</b>. Empty price = Dine-In price. Order types are saved with <b>Save</b>; Own prices saves at once.
                {otPricingMsg && <div style={{ marginTop: 6, color: '#15803d', fontWeight: 600 }}>{otPricingMsg}</div>}
              </div>

              {/* Default Order Type */}
              <label style={{ fontSize: '12px', fontWeight: '600', color: '#6b7280', marginBottom: '6px', display: 'block' }}>
                Default Order Type
              </label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {(Array.isArray(posSettings.orderTypes)
                  ? posSettings.orderTypes
                  : [
                      { id: 'dine-in', label: 'Dine-in', enabled: true },
                      { id: 'takeaway', label: 'Takeaway', enabled: true },
                      { id: 'delivery', label: 'Delivery', enabled: true },
                    ]
                ).filter(t => t.enabled).map((ot) => (
                  <button
                    key={ot.id}
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, defaultOrderType: ot.id }))}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '8px',
                      fontSize: '13px',
                      fontWeight: 500,
                      border: (posSettings.defaultOrderType || 'dine-in') === ot.id ? '1px solid #111827' : '1px solid #e5e7eb',
                      background: (posSettings.defaultOrderType || 'dine-in') === ot.id ? '#111827' : 'white',
                      color: (posSettings.defaultOrderType || 'dine-in') === ot.id ? 'white' : '#374151',
                      cursor: 'pointer',
                      transition: 'all 0.15s'
                    }}
                  >
                    {ot.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* General POS Options */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                General
              </label>

              {/* Search Bar Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideSearchBar: !prev.hideSearchBar }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideSearchBar
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Search Bar</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Floating search bar on the POS screen</div>
                </div>
              </div>

              {/* Hide Out-of-Stock Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideOutOfStock: !prev.hideOutOfStock }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideOutOfStock
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Hide Out-of-Stock Items</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Completely hide from billing instead of showing grayed out</div>
                </div>
              </div>

              {/* Dashboard Version */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div style={{ width: 28, display: 'flex', justifyContent: 'center' }}>
                  <FaDesktop size={18} color="#6b7280" />
                </div>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Dashboard Version</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af', marginBottom: '4px' }}>Switch between Classic and Modern billing UI</div>
                  <select
                    value={posSettings.dashboardVersion || 'v1'}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, dashboardVersion: e.target.value }))}
                    style={{
                      padding: '6px 10px',
                      fontSize: '13px',
                      border: '1px solid #d1d5db',
                      borderRadius: '6px',
                      background: '#fff',
                      color: '#374151',
                      cursor: 'pointer',
                      outline: 'none',
                    }}
                  >
                    <option value="v1">Classic</option>
                    <option value="v2">Modern (Dark)</option>
                  </select>
                </div>
              </div>

              {/* Seat-Level Ordering */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div style={{ width: 28, display: 'flex', justifyContent: 'center' }}>
                  <FaChair size={18} color="#6b7280" />
                </div>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Seat / Chair Ordering</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af', marginBottom: '4px' }}>How chairs are handled on POS while taking a dine-in order</div>
                  <select
                    value={posSettings.seatOrdering || ''}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, seatOrdering: e.target.value }))}
                    style={{
                      padding: '6px 10px',
                      fontSize: '13px',
                      border: '1px solid #d1d5db',
                      borderRadius: '6px',
                      background: '#fff',
                      color: '#374151',
                      cursor: 'pointer',
                      outline: 'none',
                      maxWidth: '320px',
                    }}
                  >
                    <option value="">Off</option>
                    <option value="optional">Per-item seats (one shared bill, items tagged 7A/7B/7C)</option>
                    <option value="chair">Per-chair orders (separate order per chair — same as QR)</option>
                    {/* 'required' (force a seat on every item) is reserved for a
                        future phase — enforcement isn't implemented yet, so the
                        option is hidden to avoid a dead setting */}
                  </select>
                </div>
              </div>
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* Register & Cashier */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Register & Cashier
              </label>

              {/* Require Register Open */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, requireRegisterOpen: !prev.requireRegisterOpen }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.requireRegisterOpen
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Require Register Open</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Must open cash register before billing</div>
                </div>
              </div>

              {/* Blind Close */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, blindClose: !prev.blindClose }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.blindClose
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Blind Close</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Hide expected cash during register close</div>
                </div>
              </div>

              {/* Require Denomination */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, requireDenomination: !prev.requireDenomination }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.requireDenomination
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Require Denomination Count</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Force cash counting by denomination on close</div>
                </div>
              </div>

              {/* Enable Shifts & Cash */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, enableShiftsCash: !prev.enableShiftsCash }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.enableShiftsCash
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Enable Shifts & Cash</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Per-staff shift tracking with cash drawer management</div>
                </div>
              </div>
              {posSettings.enableShiftsCash && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px', marginLeft: '18px' }}>
                  <button
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, shiftBillsInOneShift: !prev.shiftBillsInOneShift }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                  >
                    {posSettings.shiftBillsInOneShift
                      ? <FaToggleOn size={28} color="#ef4444" />
                      : <FaToggleOff size={28} color="#d1d5db" />}
                  </button>
                  <div>
                    <span style={{ fontSize: '13px', color: '#374151' }}>Each bill in one shift only</span>
                    <div style={{ fontSize: '11px', color: '#9ca3af' }}>A bill counts in the shift of the person who billed it. The owner / admin shift no longer also counts it, so shift totals add up to real sales.</div>
                  </div>
                </div>
              )}
            </div>

            {/* Weighing Scale (Electron desktop only) */}
            {/* Cash Drawer */}
            {typeof window !== 'undefined' && (window.electronAPI?.cashDrawer || window.Capacitor) && (
              <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#ecfdf5', borderRadius: '10px', border: '1px solid #6ee7b7' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: posSettings.enableCashDrawer ? '12px' : '0' }}>
                  <button
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, enableCashDrawer: !prev.enableCashDrawer }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                  >
                    {posSettings.enableCashDrawer
                      ? <FaToggleOn size={28} color="#059669" />
                      : <FaToggleOff size={28} color="#d1d5db" />}
                  </button>
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#065f46' }}>Cash Drawer</span>
                    <div style={{ fontSize: '11px', color: '#047857' }}>Auto-open cash drawer when Cash payment is completed</div>
                  </div>
                </div>
                {posSettings.enableCashDrawer && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {/* Connection mode */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <label style={{ fontSize: '12px', fontWeight: '500', color: '#374151', minWidth: '90px' }}>Connection:</label>
                      <select
                        value={posSettings.cashDrawerMode || 'printer'}
                        onChange={(e) => setPosSettings(prev => ({ ...prev, cashDrawerMode: e.target.value }))}
                        style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px' }}
                      >
                        <option value="printer">Via Printer (RJ11 to DK port)</option>
                        <option value="usb">Via USB Trigger (serial port)</option>
                      </select>
                    </div>
                    {posSettings.cashDrawerMode === 'printer' || !posSettings.cashDrawerMode ? (
                      <p style={{ fontSize: '10px', color: '#6b7280', margin: 0, padding: '0 0 0 98px' }}>
                        Sends kick command to your bill printer. Connect drawer to printer&apos;s DK port via RJ11 cable.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <label style={{ fontSize: '12px', fontWeight: '500', color: '#374151', minWidth: '90px' }}>USB Port:</label>
                        <select
                          id="drawer-port-select"
                          defaultValue={posSettings.cashDrawerPort || ''}
                          onChange={(e) => setPosSettings(prev => ({ ...prev, cashDrawerPort: e.target.value }))}
                          style={{ flex: 1, padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px' }}
                        >
                          <option value="" disabled>Select serial port...</option>
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            if (!window.electronAPI?.scale?.listPorts) return;
                            const result = await window.electronAPI.scale.listPorts();
                            const select = document.getElementById('drawer-port-select');
                            if (select && result.ports) {
                              select.innerHTML = '<option value="" disabled>Select serial port...</option>';
                              result.ports.forEach(p => {
                                const opt = document.createElement('option');
                                opt.value = p.path;
                                opt.textContent = `${p.path} ${p.manufacturer ? `(${p.manufacturer})` : ''}`;
                                if (p.path === posSettings.cashDrawerPort) opt.selected = true;
                                select.appendChild(opt);
                              });
                            }
                          }}
                          style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: 'white', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap' }}
                        >
                          Refresh
                        </button>
                      </div>
                    )}
                    {/* Test button + diagnostics */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        onClick={async () => {
                          const statusEl = document.getElementById('drawer-test-status');
                          const diagEl = document.getElementById('drawer-diagnostics');
                          if (statusEl) { statusEl.textContent = 'Opening...'; statusEl.style.color = '#6b7280'; }
                          if (diagEl) { diagEl.textContent = ''; diagEl.style.display = 'none'; }
                          try {
                            const result = await window.electronAPI.cashDrawer.open();
                            if (result.success) {
                              const detail = result.mode === 'usb'
                                ? `USB: ${result.port}`
                                : `Printer: ${result.printer}${result.diagnostics?.method ? ' (via ' + result.diagnostics.method + ')' : ''}`;
                              if (statusEl) { statusEl.textContent = `Drawer opened — ${detail}`; statusEl.style.color = '#059669'; }
                            } else {
                              if (statusEl) { statusEl.textContent = `Failed: ${result.error}`; statusEl.style.color = '#dc2626'; }
                            }
                            if (diagEl && result.diagnostics) {
                              diagEl.textContent = JSON.stringify(result.diagnostics, null, 2);
                              diagEl.style.display = 'block';
                            }
                          } catch (err) {
                            if (statusEl) { statusEl.textContent = `Error: ${err.message}`; statusEl.style.color = '#dc2626'; }
                          }
                        }}
                        style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#059669', color: 'white', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}
                      >
                        Test Drawer
                      </button>
                      <div id="drawer-test-status" style={{ fontSize: '12px', color: '#6b7280' }}></div>
                    </div>
                    <pre id="drawer-diagnostics" style={{ fontSize: '10px', color: '#6b7280', backgroundColor: '#f3f4f6', padding: '6px 8px', borderRadius: '6px', margin: '6px 0 0', whiteSpace: 'pre-wrap', wordBreak: 'break-all', display: 'none' }}></pre>
                  </div>
                )}
              </div>
            )}

            {typeof window !== 'undefined' && window.electronAPI?.scale && (
              <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#fefce8', borderRadius: '10px', border: '1px solid #fde047' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                  <button
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, enableWeighingScale: !prev.enableWeighingScale }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                  >
                    {posSettings.enableWeighingScale
                      ? <FaToggleOn size={28} color="#ca8a04" />
                      : <FaToggleOff size={28} color="#d1d5db" />}
                  </button>
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#854d0e' }}>⚖️ Weighing Scale</span>
                    <div style={{ fontSize: '11px', color: '#a16207' }}>USB/Serial scale for weight-based billing</div>
                  </div>
                </div>
                {posSettings.enableWeighingScale && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    {/* Port selection */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <select
                        id="scale-port-select"
                        style={{ flex: 1, padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px' }}
                        defaultValue=""
                      >
                        <option value="" disabled>Select serial port...</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          const result = await window.electronAPI.scale.listPorts();
                          const select = document.getElementById('scale-port-select');
                          if (select && result.ports) {
                            select.innerHTML = '<option value="" disabled>Select serial port...</option>';
                            result.ports.forEach(p => {
                              const opt = document.createElement('option');
                              opt.value = p.path;
                              opt.textContent = `${p.path} ${p.manufacturer ? `(${p.manufacturer})` : ''}`;
                              select.appendChild(opt);
                            });
                            if (result.ports.length === 0) {
                              const opt = document.createElement('option');
                              opt.value = '';
                              opt.textContent = 'No ports found — check USB connection';
                              opt.disabled = true;
                              select.appendChild(opt);
                            }
                          }
                        }}
                        style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: 'white', fontSize: '12px', cursor: 'pointer', whiteSpace: 'nowrap' }}
                      >
                        Refresh Ports
                      </button>
                    </div>
                    {/* Baud rate */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <label style={{ fontSize: '12px', fontWeight: '500', color: '#374151', minWidth: '70px' }}>Baud Rate:</label>
                      <select
                        id="scale-baud-select"
                        defaultValue="9600"
                        style={{ padding: '8px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '12px' }}
                      >
                        <option value="4800">4800</option>
                        <option value="9600">9600</option>
                        <option value="19200">19200</option>
                        <option value="38400">38400</option>
                      </select>
                    </div>
                    {/* Test connection button */}
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={async () => {
                          const portSelect = document.getElementById('scale-port-select');
                          const baudSelect = document.getElementById('scale-baud-select');
                          const statusEl = document.getElementById('scale-test-status');
                          const port = portSelect?.value;
                          const baud = parseInt(baudSelect?.value) || 9600;
                          if (!port) {
                            if (statusEl) statusEl.textContent = '❌ Select a port first';
                            return;
                          }
                          if (statusEl) statusEl.textContent = '⏳ Connecting...';
                          try {
                            const result = await window.electronAPI.scale.connect(port, baud);
                            if (result.success) {
                              if (statusEl) statusEl.textContent = '✅ Connected! Waiting for weight reading...';
                              // Wait 3s for a reading
                              setTimeout(async () => {
                                const weight = await window.electronAPI.scale.getWeight();
                                if (weight.reading) {
                                  if (statusEl) statusEl.textContent = `✅ Connected — Reading: ${weight.reading.weight} ${weight.reading.unit} (${weight.reading.stable ? 'stable' : 'unstable'})`;
                                } else {
                                  if (statusEl) statusEl.textContent = '✅ Connected — No weight reading yet (place item on scale)';
                                }
                              }, 3000);
                            } else {
                              if (statusEl) statusEl.textContent = `❌ Failed: ${result.error}`;
                            }
                          } catch (err) {
                            if (statusEl) statusEl.textContent = `❌ Error: ${err.message}`;
                          }
                        }}
                        style={{ padding: '8px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#ca8a04', color: 'white', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}
                      >
                        Test Connection
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await window.electronAPI.scale.disconnect();
                          const statusEl = document.getElementById('scale-test-status');
                          if (statusEl) statusEl.textContent = '⚪ Disconnected';
                        }}
                        style={{ padding: '8px 16px', borderRadius: '8px', border: '1px solid #d1d5db', backgroundColor: 'white', fontSize: '12px', cursor: 'pointer' }}
                      >
                        Disconnect
                      </button>
                    </div>
                    <div id="scale-test-status" style={{ fontSize: '12px', color: '#6b7280', padding: '4px 0' }}></div>

                    {/* Scale Barcode Settings */}
                    <div style={{ marginTop: '10px', padding: '10px 12px', backgroundColor: '#fffbeb', borderRadius: '8px', border: '1px solid #fde68a' }}>
                      <div style={{ fontSize: '12px', fontWeight: '600', color: '#92400e', marginBottom: '8px' }}>Label Printing Scale Barcode</div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151', minWidth: '80px' }}>Flag Prefix:</label>
                        <input
                          type="text"
                          value={posSettings.scaleBarcodeFlag || '20'}
                          onChange={(e) => {
                            const val = e.target.value.replace(/\D/g, '').slice(0, 2);
                            setPosSettings(prev => ({ ...prev, scaleBarcodeFlag: val }));
                          }}
                          maxLength={2}
                          placeholder="20"
                          style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px', width: '50px', fontFamily: 'monospace', letterSpacing: '2px', textAlign: 'center' }}
                        />
                        <p style={{ fontSize: '10px', color: '#92400e', margin: 0 }}>
                          EAN-13 prefix (usually 20 or 21) — must match your scale setting
                        </p>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' }}>
                        <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151', minWidth: '80px' }}>PLU Digits:</label>
                        <select
                          value={posSettings.scalePluDigits || '4'}
                          onChange={(e) => setPosSettings(prev => ({ ...prev, scalePluDigits: e.target.value }))}
                          style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px', width: '60px', fontFamily: 'monospace', textAlign: 'center', backgroundColor: '#fff' }}
                        >
                          <option value="4">4</option>
                          <option value="5">5</option>
                        </select>
                        <p style={{ fontSize: '10px', color: '#92400e', margin: 0 }}>
                          Item code length — 4 digits (common) or 5 digits (some scales)
                        </p>
                      </div>
                      <p style={{ fontSize: '10px', color: '#78716c', margin: '6px 0 0', lineHeight: '1.4' }}>
                        When a barcode starting with this prefix is scanned, the system will extract the PLU code and weight, then auto-add the item to the cart.
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Scale Barcode (Label Printing Scale) — visible on all platforms */}
            {!(typeof window !== 'undefined' && window.electronAPI?.scale && posSettings.enableWeighingScale) && (
              <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#fffbeb', borderRadius: '10px', border: '1px solid #fde68a' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                  <span style={{ fontSize: '13px', fontWeight: '600', color: '#92400e' }}>⚖️ Scale Barcode (Label Printing Scale)</span>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                  <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151', minWidth: '80px' }}>Flag Prefix:</label>
                  <input
                    type="text"
                    value={posSettings.scaleBarcodeFlag || '20'}
                    onChange={(e) => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 2);
                      setPosSettings(prev => ({ ...prev, scaleBarcodeFlag: val }));
                    }}
                    maxLength={2}
                    placeholder="20"
                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px', width: '50px', fontFamily: 'monospace', letterSpacing: '2px', textAlign: 'center' }}
                  />
                  <p style={{ fontSize: '10px', color: '#92400e', margin: 0 }}>
                    EAN-13 prefix (usually 20 or 21) — must match your scale setting
                  </p>
                </div>
                <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginTop: '8px' }}>
                  <label style={{ fontSize: '11px', fontWeight: '500', color: '#374151', minWidth: '80px' }}>PLU Digits:</label>
                  <select
                    value={posSettings.scalePluDigits || '4'}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, scalePluDigits: e.target.value }))}
                    style={{ padding: '6px 10px', borderRadius: '6px', border: '1px solid #d1d5db', fontSize: '12px', width: '60px', fontFamily: 'monospace', textAlign: 'center', backgroundColor: '#fff' }}
                  >
                    <option value="4">4</option>
                    <option value="5">5</option>
                  </select>
                  <p style={{ fontSize: '10px', color: '#92400e', margin: 0 }}>
                    Item code length in barcode — 4 digits (common) or 5 digits (some scales)
                  </p>
                </div>
                <p style={{ fontSize: '10px', color: '#78716c', margin: '6px 0 0', lineHeight: '1.4' }}>
                  When a barcode starting with this prefix is scanned, the system extracts the PLU code and weight, then auto-adds the item to the cart. Assign PLU codes in Menu → Edit Item → Sold by Weight.
                </p>
              </div>
            )}

            {/* Customer-Facing Display */}
            {typeof window !== 'undefined' && window.electronAPI?.display && (
              <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#eff6ff', borderRadius: '10px', border: '1px solid #93c5fd' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, enableCustomerDisplay: !prev.enableCustomerDisplay }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                  >
                    {posSettings.enableCustomerDisplay
                      ? <FaToggleOn size={28} color="#2563eb" />
                      : <FaToggleOff size={28} color="#d1d5db" />}
                  </button>
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: '600', color: '#1e40af' }}>Customer-Facing Display</span>
                    <div style={{ fontSize: '11px', color: '#3b82f6' }}>Show order items and totals on a secondary screen for customers</div>
                  </div>
                </div>
              </div>
            )}

            {/* Restaurant Timezone */}
            <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#f0fdf4', borderRadius: '10px', border: '1px solid #bbf7d0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                <FaClock size={16} color="#15803d" />
                <span style={{ fontSize: '13px', fontWeight: '600', color: '#14532d' }}>Restaurant Timezone</span>
              </div>
              <select
                value={posSettings.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone}
                onChange={(e) => setPosSettings(prev => ({ ...prev, timezone: e.target.value }))}
                style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #bbf7d0', fontSize: '12px', backgroundColor: 'white', color: '#374151' }}
              >
                <optgroup label="India & South Asia">
                  <option value="Asia/Kolkata">Asia/Kolkata (UTC+5:30)</option>
                  <option value="Asia/Colombo">Asia/Colombo (UTC+5:30)</option>
                  <option value="Asia/Dhaka">Asia/Dhaka (UTC+6:00)</option>
                  <option value="Asia/Kathmandu">Asia/Kathmandu (UTC+5:45)</option>
                </optgroup>
                <optgroup label="Middle East">
                  <option value="Asia/Dubai">Asia/Dubai (UTC+4:00)</option>
                  <option value="Asia/Qatar">Asia/Qatar (UTC+3:00)</option>
                  <option value="Asia/Riyadh">Asia/Riyadh (UTC+3:00)</option>
                  <option value="Asia/Bahrain">Asia/Bahrain (UTC+3:00)</option>
                  <option value="Asia/Kuwait">Asia/Kuwait (UTC+3:00)</option>
                  <option value="Asia/Muscat">Asia/Muscat (UTC+4:00)</option>
                </optgroup>
                <optgroup label="Southeast Asia">
                  <option value="Asia/Singapore">Asia/Singapore (UTC+8:00)</option>
                  <option value="Asia/Bangkok">Asia/Bangkok (UTC+7:00)</option>
                  <option value="Asia/Jakarta">Asia/Jakarta (UTC+7:00)</option>
                  <option value="Asia/Kuala_Lumpur">Asia/Kuala Lumpur (UTC+8:00)</option>
                </optgroup>
                <optgroup label="East Asia">
                  <option value="Asia/Tokyo">Asia/Tokyo (UTC+9:00)</option>
                  <option value="Asia/Shanghai">Asia/Shanghai (UTC+8:00)</option>
                  <option value="Asia/Hong_Kong">Asia/Hong Kong (UTC+8:00)</option>
                  <option value="Asia/Seoul">Asia/Seoul (UTC+9:00)</option>
                </optgroup>
                <optgroup label="Europe">
                  <option value="Europe/London">Europe/London (UTC+0/+1)</option>
                  <option value="Europe/Paris">Europe/Paris (UTC+1/+2)</option>
                  <option value="Europe/Berlin">Europe/Berlin (UTC+1/+2)</option>
                  <option value="Europe/Istanbul">Europe/Istanbul (UTC+3:00)</option>
                  <option value="Europe/Moscow">Europe/Moscow (UTC+3:00)</option>
                </optgroup>
                <optgroup label="Americas">
                  <option value="America/New_York">America/New York (UTC-5/-4)</option>
                  <option value="America/Chicago">America/Chicago (UTC-6/-5)</option>
                  <option value="America/Denver">America/Denver (UTC-7/-6)</option>
                  <option value="America/Los_Angeles">America/Los Angeles (UTC-8/-7)</option>
                  <option value="America/Toronto">America/Toronto (UTC-5/-4)</option>
                </optgroup>
                <optgroup label="Africa">
                  <option value="Africa/Cairo">Africa/Cairo (UTC+2:00)</option>
                  <option value="Africa/Lagos">Africa/Lagos (UTC+1:00)</option>
                  <option value="Africa/Nairobi">Africa/Nairobi (UTC+3:00)</option>
                </optgroup>
                <optgroup label="Oceania">
                  <option value="Australia/Sydney">Australia/Sydney (UTC+10/+11)</option>
                  <option value="Pacific/Auckland">Pacific/Auckland (UTC+12/+13)</option>
                </optgroup>
              </select>
              <p style={{ fontSize: '10px', color: '#6b7280', margin: '6px 0 0' }}>
                Used for daily reports, order date boundaries, and invoice timestamps
              </p>
            </div>

            {/* Business Day Timing */}
            <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#f0f9ff', borderRadius: '10px', border: '1px solid #bae6fd' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: posSettings.businessDayStartHour > 0 ? '12px' : '0' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({
                    ...prev,
                    businessDayStartHour: prev.businessDayStartHour > 0 ? 0 : 3
                  }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.businessDayStartHour > 0
                    ? <FaToggleOn size={28} color="#0284c7" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', fontWeight: '600', color: '#0c4a6e' }}>Custom Business Day Start</span>
                  <div style={{ fontSize: '11px', color: '#0369a1' }}>For restaurants operating past midnight — orders after 12 AM count as previous day</div>
                </div>
              </div>
              {posSettings.businessDayStartHour > 0 && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <span style={{ fontSize: '12px', color: '#374151' }}>Day starts at:</span>
                  <select
                    value={posSettings.businessDayStartHour || 3}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, businessDayStartHour: Number(e.target.value) }))}
                    style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #bae6fd', fontSize: '12px', backgroundColor: 'white' }}
                  >
                    <option value={1}>1:00 AM</option>
                    <option value={2}>2:00 AM</option>
                    <option value={3}>3:00 AM</option>
                    <option value={4}>4:00 AM</option>
                    <option value={5}>5:00 AM</option>
                    <option value={6}>6:00 AM</option>
                  </select>
                  <span style={{ fontSize: '11px', color: '#6b7280' }}>
                    Orders before {posSettings.businessDayStartHour || 3}:00 AM count as previous day
                  </span>
                </div>
              )}
            </div>

            {/* Week starts on Monday — weekly reports (Books weekly, HQ weekly chart) and calendars.
                OFF by default → every screen keeps its current week. */}
            <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#f0f9ff', borderRadius: '10px', border: '1px solid #bae6fd' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, weekStartsOn: prev.weekStartsOn === 'monday' ? 'sunday' : 'monday' }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.weekStartsOn === 'monday'
                    ? <FaToggleOn size={28} color="#0284c7" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', fontWeight: '600', color: '#0c4a6e' }}>Week starts on Monday</span>
                  <div style={{ fontSize: '11px', color: '#0369a1' }}>Weekly reports and calendars run Monday – Sunday (like Zomato / Swiggy reports). Off: Sunday – Saturday.</div>
                </div>
              </div>
            </div>

            {/* Hotel & In-Room Dining — single switch that turns on room bookings + room service on the
                billing screen. OFF by default → the billing screen stays a normal restaurant. */}
            <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#eef2ff', borderRadius: '10px', border: '1px solid #c7d2fe' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: posSettings.inRoomDiningEnabled ? '12px' : '0' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, inRoomDiningEnabled: !prev.inRoomDiningEnabled }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.inRoomDiningEnabled
                    ? <FaToggleOn size={28} color="#6366f1" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', fontWeight: '600', color: '#3730a3' }}>🏨 Hotel & In-Room Dining</span>
                  <div style={{ fontSize: '11px', color: '#4f46e5' }}>Adds a Room option on the billing screen so staff can order food to a checked-in room. Turn on if this property has rooms.</div>
                </div>
              </div>
              {posSettings.inRoomDiningEnabled && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', paddingTop: '4px' }}>
                  <span style={{ fontSize: '12px', color: '#374151' }}>Room Tax (optional):</span>
                  <input
                    type="number" min="0" step="0.1"
                    value={posSettings.roomTaxRate ?? ''}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, roomTaxRate: e.target.value === '' ? '' : Number(e.target.value) }))}
                    placeholder="0"
                    style={{ width: '70px', padding: '6px 8px', borderRadius: '8px', border: '1px solid #c7d2fe', fontSize: '12px', backgroundColor: 'white' }}
                  />
                  <span style={{ fontSize: '12px', color: '#374151' }}>% ·</span>
                  <input
                    type="text"
                    value={posSettings.roomTaxName ?? ''}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, roomTaxName: e.target.value }))}
                    placeholder="Tax name (e.g. GST, VAT)"
                    style={{ width: '160px', padding: '6px 8px', borderRadius: '8px', border: '1px solid #c7d2fe', fontSize: '12px', backgroundColor: 'white' }}
                  />
                  <span style={{ fontSize: '11px', color: '#6b7280' }}>Applied to room charges on the checkout invoice. Leave 0 for no room tax.</span>
                </div>
              )}
            </div>

            {/* Token Display System */}
            <div style={{ marginBottom: '16px', padding: '14px', backgroundColor: '#fefce8', borderRadius: '10px', border: '1px solid #fde68a' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <span style={{ fontSize: '18px' }}>📺</span>
                <span style={{ fontSize: '13px', fontWeight: '600', color: '#713f12' }}>Token Display System</span>
              </div>

              {/* Enable Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, tokenDisplayEnabled: !prev.tokenDisplayEnabled }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.tokenDisplayEnabled
                    ? <FaToggleOn size={28} color="#eab308" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Enable Token Display</span>
                  <div style={{ fontSize: '11px', color: '#92400e' }}>Show order token numbers on a TV/monitor for customers</div>
                </div>
              </div>

              {posSettings.tokenDisplayEnabled && (
                <div style={{ marginLeft: '38px' }}>
                  {/* PIN Protection */}
                  <div style={{ marginBottom: '12px' }}>
                    <label style={{ fontSize: '12px', color: '#374151', display: 'block', marginBottom: '4px' }}>PIN Protection (optional, 4-6 digits)</label>
                    <input
                      type="text"
                      placeholder="Leave empty for no PIN"
                      value={posSettings.tokenDisplayPin || ''}
                      onChange={(e) => setPosSettings(prev => ({ ...prev, tokenDisplayPin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                      maxLength={6}
                      style={{
                        width: '180px', padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: '8px',
                        fontSize: '16px', fontFamily: 'monospace', letterSpacing: '4px', textAlign: 'center', backgroundColor: '#fafafa',
                      }}
                    />
                    {posSettings.tokenDisplayPin && posSettings.tokenDisplayPin.length > 0 && posSettings.tokenDisplayPin.length < 4 && (
                      <div style={{ fontSize: '11px', color: '#ef4444', marginTop: '4px' }}>PIN must be at least 4 digits</div>
                    )}
                  </div>

                  {/* Auto-clear seconds */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                    <label style={{ fontSize: '12px', color: '#374151' }}>Auto-clear ready tokens after:</label>
                    <select
                      value={posSettings.tokenDisplayAutoClearSeconds || 60}
                      onChange={(e) => setPosSettings(prev => ({ ...prev, tokenDisplayAutoClearSeconds: Number(e.target.value) }))}
                      style={{ padding: '6px 10px', borderRadius: '8px', border: '1px solid #e5e7eb', fontSize: '12px', backgroundColor: 'white' }}
                    >
                      <option value={30}>30 seconds</option>
                      <option value={60}>60 seconds</option>
                      <option value={90}>90 seconds</option>
                      <option value={120}>2 minutes</option>
                      <option value={180}>3 minutes</option>
                      <option value={300}>5 minutes</option>
                    </select>
                  </div>

                  {/* Show customer name */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
                    <button
                      type="button"
                      onClick={() => setPosSettings(prev => ({ ...prev, tokenDisplayShowName: prev.tokenDisplayShowName === false ? true : false }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.tokenDisplayShowName !== false
                        ? <FaToggleOn size={24} color="#eab308" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <span style={{ fontSize: '12px', color: '#374151' }}>Show customer name</span>
                  </div>

                  {/* Show order type */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                    <button
                      type="button"
                      onClick={() => setPosSettings(prev => ({ ...prev, tokenDisplayShowOrderType: prev.tokenDisplayShowOrderType === false ? true : false }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.tokenDisplayShowOrderType !== false
                        ? <FaToggleOn size={24} color="#eab308" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <span style={{ fontSize: '12px', color: '#374151' }}>Show order type badge</span>
                  </div>

                  {/* Display URL */}
                  <div style={{ padding: '10px', backgroundColor: '#fffbeb', borderRadius: '8px', border: '1px solid #fde68a' }}>
                    <label style={{ fontSize: '11px', color: '#92400e', display: 'block', marginBottom: '4px' }}>
                      Display URL for <strong>{selectedRestaurant?.name || 'this restaurant'}</strong> (open on TV browser)
                    </label>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <input
                        type="text"
                        readOnly
                        value={typeof window !== 'undefined' ? `${window.location.origin}/token-display?restaurant=${selectedRestaurant?.id || ''}` : ''}
                        style={{
                          flex: 1, padding: '6px 10px', border: '1px solid #e5e7eb', borderRadius: '6px',
                          fontSize: '11px', backgroundColor: '#fff', color: '#374151', fontFamily: 'monospace',
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const url = `${window.location.origin}/token-display?restaurant=${selectedRestaurant?.id || ''}`;
                          navigator.clipboard.writeText(url).catch(() => {});
                        }}
                        style={{
                          padding: '6px 12px', border: '1px solid #e5e7eb', borderRadius: '6px',
                          fontSize: '11px', backgroundColor: '#fff', cursor: 'pointer', color: '#374151', whiteSpace: 'nowrap',
                        }}
                      >
                        📋 Copy
                      </button>
                    </div>
                    <div style={{ fontSize: '11px', color: '#92400e', marginTop: '6px' }}>
                      Easier: open <strong>dineopen.com/tv</strong> on the TV and scan its code — no link or PIN to type. <Link href="/screens" style={{ color: '#c2410c', fontWeight: 600 }}>TV Screens →</Link>
                    </div>
                  </div>

                  {/* Customer "order ready" WhatsApp alert */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                    <button
                      type="button"
                      onClick={() => setPosSettings(prev => ({ ...prev, orderReadyAlertEnabled: !prev.orderReadyAlertEnabled }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.orderReadyAlertEnabled
                        ? <FaToggleOn size={24} color="#eab308" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <div>
                      <span style={{ fontSize: '12px', color: '#374151' }}>Send customer a WhatsApp when order is ready</span>
                      <div style={{ fontSize: '10px', color: '#9ca3af' }}>Requires WhatsApp connected. Includes a link to the customer&apos;s live order tracker.</div>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Button Visibility & Labels */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Buttons
              </label>

              {/* Save Order Toggle + Label */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideSaveOrder: !prev.hideSaveOrder }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideSaveOrder
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Save Order</span>
                <input
                  type="text"
                  placeholder="Save Order"
                  value={posSettings.saveOrderLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, saveOrderLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>

              {/* Place Order Toggle + Label */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hidePlaceOrder: !prev.hidePlaceOrder }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hidePlaceOrder
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Place Order</span>
                <input
                  type="text"
                  placeholder="Place Order"
                  value={posSettings.placeOrderLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, placeOrderLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>

              {/* Complete Billing Label (always shown, can't hide) */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                <FaToggleOn size={28} color="#9ca3af" style={{ opacity: 0.5 }} />
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Complete Billing</span>
                <input
                  type="text"
                  placeholder="Complete Billing"
                  value={posSettings.completeBillingLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, completeBillingLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>
              <p style={{ fontSize: '11px', color: '#9ca3af', margin: '4px 0 0 38px' }}>
                {t('admin.completeBillingAlwaysVisible')}
              </p>

              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block', marginTop: '16px' }}>
                {t('admin.advancedFeatures')}
              </label>

              {/* Allow Custom Items */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, allowCustomItems: !prev.allowCustomItems }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.allowCustomItems
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{t('admin.allowCustomItems')}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{t('admin.allowCustomItemsDesc')}</div>
                </div>
              </div>
              {posSettings.allowCustomItems && (() => {
                const settingKey = 'customItemRoles';
                const roles = billingSettings[settingKey] || [];
                const isAll = roles.length === 0;
                return (
                  <div style={{ marginTop: '8px', marginBottom: '12px' }}>
                    <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '5px' }}>Who can add custom items?</label>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {allRoles.map(role => {
                        const isSelected = isAll || roles.includes(role);
                        return (
                          <button key={role} onClick={(e) => {
                            e.stopPropagation();
                            if (isAll) {
                              updateBillingSetting(settingKey, allRoles.filter(r => r !== role));
                            } else {
                              const current = billingSettings[settingKey] || [];
                              const updated = isSelected ? current.filter(r => r !== role) : [...current, role];
                              updateBillingSetting(settingKey, updated.length === allRoles.length ? [] : (updated.length > 0 ? updated : []));
                            }
                          }}
                          style={{
                            padding: '4px 10px', borderRadius: '14px', fontSize: '11px', fontWeight: 600,
                            border: isSelected ? '1px solid #111827' : '1px solid #d1d5db',
                            backgroundColor: isSelected ? '#111827' : 'white',
                            color: isSelected ? 'white' : '#6b7280',
                            cursor: 'pointer', textTransform: 'capitalize', transition: 'all 0.15s'
                          }}>{role}</button>
                        );
                      })}
                    </div>
                    {isAll && <p style={{ fontSize: '9px', color: '#94a3b8', margin: '4px 0 0 0' }}>All roles — click a role to restrict</p>}
                  </div>
                );
              })()}

              {/* Allow Price Edit */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, allowPriceEdit: !prev.allowPriceEdit }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.allowPriceEdit
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{t('admin.allowPriceEdit')}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{t('admin.allowPriceEditDesc')}</div>
                </div>
              </div>
              {posSettings.allowPriceEdit && (() => {
                const settingKey = 'priceEditRoles';
                const roles = billingSettings[settingKey] || [];
                const isAll = roles.length === 0;
                return (
                  <div style={{ marginTop: '8px', marginBottom: '12px' }}>
                    <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '5px' }}>Who can edit prices?</label>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {allRoles.map(role => {
                        const isSelected = isAll || roles.includes(role);
                        return (
                          <button key={role} onClick={(e) => {
                            e.stopPropagation();
                            if (isAll) {
                              updateBillingSetting(settingKey, allRoles.filter(r => r !== role));
                            } else {
                              const current = billingSettings[settingKey] || [];
                              const updated = isSelected ? current.filter(r => r !== role) : [...current, role];
                              updateBillingSetting(settingKey, updated.length === allRoles.length ? [] : (updated.length > 0 ? updated : []));
                            }
                          }}
                          style={{
                            padding: '4px 10px', borderRadius: '14px', fontSize: '11px', fontWeight: 600,
                            border: isSelected ? '1px solid #111827' : '1px solid #d1d5db',
                            backgroundColor: isSelected ? '#111827' : 'white',
                            color: isSelected ? 'white' : '#6b7280',
                            cursor: 'pointer', textTransform: 'capitalize', transition: 'all 0.15s'
                          }}>{role}</button>
                        );
                      })}
                    </div>
                    {isAll && <p style={{ fontSize: '9px', color: '#94a3b8', margin: '4px 0 0 0' }}>All roles — click a role to restrict</p>}
                  </div>
                );
              })()}

              {/* Staff PIN keypad login — restaurant-level enable (drives the opt-in roster endpoint). */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, staffPinLoginEnabled: !prev.staffPinLoginEnabled }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.staffPinLoginEnabled
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Staff terminal login</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Let staff sign in on a terminal with their Staff ID + PIN (or password), instead of owner phone/Google. Remember to Save.</div>
                </div>
              </div>

              {/* Per-device control — turn THIS browser/terminal into the staff keypad screen. Device-only
                  (localStorage); does not affect any other device or the public web login. */}
              {posSettings.staffPinLoginEnabled && (
                <div style={{ marginLeft: '38px', marginBottom: '14px', padding: '10px 12px', background: '#f8fafc', border: '1px solid #e5e7eb', borderRadius: '10px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600, color: '#334155', marginBottom: '4px' }}>
                    This device: {staffPinDeviceOn ? <span style={{ color: '#16a34a' }}>staff keypad ON</span> : <span style={{ color: '#94a3b8' }}>normal owner login</span>}
                  </div>
                  <div style={{ fontSize: '11px', color: '#94a3b8', marginBottom: '8px' }}>
                    {staffPinDeviceOn
                      ? 'After logout, this device shows the staff login (Staff ID + PIN/password) for this restaurant. It keeps an “Owner login →” escape.'
                      : 'Switch this device to show the staff login screen after logout. Only affects this device/browser.'}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        if (staffPinDeviceOn) {
                          setLoginMode('default'); setStaffPinConfig(null); setStaffPinDeviceOn(false);
                        } else {
                          if (!selectedRestaurant?.id) { alert('Select a restaurant first.'); return; }
                          setStaffPinConfig({ restaurantId: selectedRestaurant.id, backend: getApiBase() });
                          setLoginMode('staffPin'); setStaffPinDeviceOn(true);
                        }
                      } catch (_) {}
                    }}
                    style={{
                      padding: '7px 14px', borderRadius: '8px', fontSize: '12px', fontWeight: 700, cursor: 'pointer',
                      border: staffPinDeviceOn ? '1px solid #ef4444' : '1px solid #16a34a',
                      background: staffPinDeviceOn ? '#fff' : '#16a34a',
                      color: staffPinDeviceOn ? '#ef4444' : '#fff',
                    }}
                  >
                    {staffPinDeviceOn ? 'Stop using keypad on this device' : 'Use staff keypad on THIS device'}
                  </button>
                </div>
              )}

              {/* Require PIN for Completed Order Edits */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, requirePinForCompletedOrderEdit: !prev.requirePinForCompletedOrderEdit }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.requirePinForCompletedOrderEdit
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Require PIN for Completed Order Edits</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Staff must enter a PIN to edit items on completed orders</div>
                </div>
              </div>

              {/* PIN Input (shown when PIN requirement is enabled). The shared PIN is stored HASHED,
                  so we can't show the current value — show a "set" chip + let them enter a new one.
                  Note: any owner/admin/manager can also approve with their own Approval PIN. */}
              {posSettings.requirePinForCompletedOrderEdit && (
                <div style={{ marginLeft: '38px', marginBottom: '12px' }}>
                  {/* Approval method — mutually-exclusive segmented toggle. Exactly one is
                      active at a time; whichever is active is the ONLY prompt staff see. */}
                  {(() => {
                    const method = posSettings.completedOrderEditApprovalMethod || 'pin';
                    return (
                      <>
                        <div style={{ fontSize: '11.5px', fontWeight: 600, color: '#64748b', marginBottom: '6px' }}>Approval method</div>
                        <div style={{ display: 'inline-flex', background: '#f1f5f9', border: '1px solid #e5e7eb', borderRadius: '10px', padding: '3px', gap: '2px', marginBottom: '12px' }}>
                          {[{ id: 'pin', label: 'Shared PIN', icon: '🔑' }, { id: 'otp', label: 'WhatsApp OTP', icon: '💬' }].map(m => {
                            const active = method === m.id;
                            return (
                              <button key={m.id} type="button"
                                aria-pressed={active}
                                onClick={() => setPosSettings(prev => ({ ...prev, completedOrderEditApprovalMethod: m.id }))}
                                style={{
                                  padding: '7px 16px', borderRadius: '8px', fontSize: '12.5px', fontWeight: 700, cursor: 'pointer',
                                  border: 'none', display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.15s',
                                  background: active ? '#fff' : 'transparent',
                                  color: active ? '#dc2626' : '#64748b',
                                  boxShadow: active ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                                }}>
                                <span>{m.icon}</span>{m.label}
                              </button>
                            );
                          })}
                        </div>

                        {method === 'otp' ? (
                          <div>
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', marginBottom: '4px' }}>Manager WhatsApp number</div>
                            <input
                              type="text"
                              placeholder="e.g. +974XXXXXXXX (with country code)"
                              value={posSettings.completedOrderEditOtpNumber || ''}
                              onChange={(e) => setPosSettings(prev => ({ ...prev, completedOrderEditOtpNumber: e.target.value.replace(/[^\d+]/g, '').slice(0, 16) }))}
                              style={{ width: '100%', maxWidth: '320px', padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', backgroundColor: '#fafafa', marginBottom: '8px' }}
                            />
                            <input
                              type="email"
                              placeholder="Manager email (fallback, optional)"
                              value={posSettings.completedOrderEditOtpEmail || ''}
                              onChange={(e) => setPosSettings(prev => ({ ...prev, completedOrderEditOtpEmail: e.target.value.trim() }))}
                              style={{ width: '100%', maxWidth: '320px', padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', backgroundColor: '#fafafa' }}
                            />
                            {/* Edge case: OTP method but no destination → nothing can be sent. */}
                            {!((posSettings.completedOrderEditOtpNumber || '').trim()) && !((posSettings.completedOrderEditOtpEmail || '').trim()) ? (
                              <div style={{ fontSize: '11px', color: '#dc2626', marginTop: '5px', fontWeight: 600 }}>⚠ Add a manager WhatsApp number (or email) — otherwise no approval code can be sent.</div>
                            ) : ((posSettings.completedOrderEditOtpNumber || '').trim() && (posSettings.completedOrderEditOtpNumber || '').replace(/\D/g, '').length < 8) ? (
                              <div style={{ fontSize: '11px', color: '#dc2626', marginTop: '5px', fontWeight: 600 }}>⚠ That number looks too short — include the country code.</div>
                            ) : null}
                            <div style={{ fontSize: '10.5px', color: '#9ca3af', marginTop: '4px' }}>
                              When staff edit a completed order, a one-time code is sent to this manager on WhatsApp (falls back to email). Requires the approved WhatsApp “edit_approval_otp” template.
                            </div>
                          </div>
                        ) : (
                          <div>
                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#64748b', marginBottom: '4px' }}>Shared PIN</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              {(posSettings.completedOrderEditPinHash || posSettings.completedOrderEditPin) && (
                                <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#15803d', background: '#dcfce7', border: '1px solid #bbf7d0', borderRadius: '999px', padding: '3px 10px' }}>✓ Shared PIN set</span>
                              )}
                              <input
                                type="text"
                                placeholder={(posSettings.completedOrderEditPinHash || posSettings.completedOrderEditPin) ? 'New PIN (blank = keep)' : 'Enter 4-6 digit PIN'}
                                value={posSettings.completedOrderEditPin || ''}
                                onChange={(e) => setPosSettings(prev => ({ ...prev, completedOrderEditPin: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                                maxLength={6}
                                style={{
                                  width: '190px', padding: '8px 12px', border: '1px solid #e5e7eb', borderRadius: '8px',
                                  fontSize: '16px', fontFamily: 'monospace', letterSpacing: '4px', textAlign: 'center', backgroundColor: '#fafafa'
                                }}
                              />
                            </div>
                            {posSettings.completedOrderEditPin && posSettings.completedOrderEditPin.length < 4 && (
                              <div style={{ fontSize: '11px', color: '#ef4444', marginTop: '4px' }}>PIN must be at least 4 digits</div>
                            )}
                            {/* Edge case: PIN method but no shared PIN set yet → only personal approver PINs work. */}
                            {!(posSettings.completedOrderEditPinHash || posSettings.completedOrderEditPin) && (
                              <div style={{ fontSize: '11px', color: '#b45309', marginTop: '5px' }}>No shared PIN yet — until you set one, only an owner/admin/manager’s personal Approval PIN will unlock edits.</div>
                            )}
                            <div style={{ fontSize: '10.5px', color: '#9ca3af', marginTop: '4px' }}>Shared PIN for completed-order edits (stored encrypted). An owner/admin/manager can also approve with their own Approval PIN.</div>
                          </div>
                        )}
                      </>
                    );
                  })()}

                  {/* Inline Save — this section sits far below the card's top Save button, so
                      surface one right here (saves all POS settings). Avoids scrolling back up. */}
                  <div style={{ marginTop: '14px', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      disabled={posSettingsSaving || !selectedRestaurant}
                      onClick={handleSaveDashboardSettings}
                      style={{
                        padding: '8px 18px', borderRadius: '8px', fontWeight: 600, fontSize: '13px', border: 'none',
                        background: posSettingsSaving ? '#e5e7eb' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                        color: posSettingsSaving ? '#9ca3af' : '#fff',
                        cursor: posSettingsSaving ? 'not-allowed' : 'pointer',
                        display: 'flex', alignItems: 'center', gap: '6px',
                        boxShadow: posSettingsSaving ? 'none' : '0 2px 8px rgba(239,68,68,0.25)'
                      }}
                    >
                      {posSettingsSaving ? <FaSpinner className="animate-spin" size={12} /> : <FaSave size={12} />}
                      {posSettingsSaving ? 'Saving…' : 'Save approval settings'}
                    </button>
                    <span style={{ fontSize: '10.5px', color: '#9ca3af' }}>Saves all POS settings on this page.</span>
                  </div>
                </div>
              )}
            </div>

            {/* Terminal PIN Lock */}
            <div style={{ marginBottom: '16px', padding: '14px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button onClick={() => setPosSettings(prev => ({ ...prev, terminalLock: { ...(prev.terminalLock || {}), enabled: !(prev.terminalLock && prev.terminalLock.enabled) } }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                  {posSettings.terminalLock?.enabled ? <FaToggleOn size={28} color="#ef4444" /> : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>🔒 Terminal PIN Lock</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Lock the POS between orders; each staff enters their PIN to unlock (orders get attributed to them).</div>
                </div>
              </div>
              {posSettings.terminalLock?.enabled && (
                <div style={{ marginLeft: '38px', marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '9px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', color: '#6b7280', fontWeight: 600 }}>Lock:</span>
                    {[{ v: 'after-order', l: 'After each order' }, { v: 'idle', l: 'After idle' }, { v: 'both', l: 'Both' }].map(o => {
                      const on = (posSettings.terminalLock?.mode || 'after-order') === o.v;
                      return <button key={o.v} onClick={() => setPosSettings(prev => ({ ...prev, terminalLock: { ...(prev.terminalLock || {}), mode: o.v } }))}
                        style={{ padding: '4px 11px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', border: on ? '1px solid #ef4444' : '1px solid #d1d5db', background: on ? '#fef2f2' : '#fff', color: on ? '#dc2626' : '#6b7280' }}>{o.l}</button>;
                    })}
                  </div>
                  {(posSettings.terminalLock?.mode === 'idle' || posSettings.terminalLock?.mode === 'both') && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '12px', color: '#6b7280' }}>Idle timeout:</span>
                      <input type="number" min="15" max="600" value={posSettings.terminalLock?.idleSeconds || 60}
                        onChange={(e) => setPosSettings(prev => ({ ...prev, terminalLock: { ...(prev.terminalLock || {}), idleSeconds: Math.max(15, parseInt(e.target.value) || 60) } }))}
                        style={{ width: '70px', padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '13px', textAlign: 'center' }} />
                      <span style={{ fontSize: '12px', color: '#9ca3af' }}>seconds</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button onClick={() => setPosSettings(prev => ({ ...prev, terminalLock: { ...(prev.terminalLock || {}), serverEnforced: !(prev.terminalLock && prev.terminalLock.serverEnforced) } }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                      {posSettings.terminalLock?.serverEnforced ? <FaToggleOn size={22} color="#ef4444" /> : <FaToggleOff size={22} color="#d1d5db" />}
                    </button>
                    <div style={{ flex: 1 }}>
                      <span style={{ fontSize: '12px', color: '#374151', fontWeight: 600 }}>Enforce on server (strict)</span>
                      <div style={{ fontSize: '10.5px', color: '#9ca3af' }}>Reject POS orders that weren&apos;t placed by an unlocked staff PIN — blocks bypassing the lock via dev tools.</div>
                    </div>
                  </div>
                  {/* Pages that stay FULLY unlocked (never covered) — for passive displays like KOT */}
                  <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: '10px' }}>
                    <span style={{ fontSize: '12px', color: '#374151', fontWeight: 600 }}>Pages that stay unlocked (never covered):</span>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '8px' }}>
                      {(() => {
                        const current = (Array.isArray(posSettings.terminalLock?.unlockedPages) ? posSettings.terminalLock.unlockedPages : ['/kot']).map(p => (p === '/orders' ? '/orderhistory' : p));
                        const PAGES = [
                          { path: '/kot', label: 'Kitchen (KOT)' },
                          { path: '/orderhistory', label: 'Orders' },
                          { path: '/tables', label: 'Tables' },
                          { path: '/home', label: 'Home' },
                          { path: '/analytics', label: 'Reports' },
                          { path: '/inventory', label: 'Inventory' },
                        ];
                        const toggle = (path) => {
                          const set = new Set(current);
                          if (set.has(path)) set.delete(path); else set.add(path);
                          setPosSettings(prev => ({ ...prev, terminalLock: { ...(prev.terminalLock || {}), unlockedPages: Array.from(set) } }));
                        };
                        return PAGES.map(({ path, label }) => {
                          const on = current.includes(path);
                          return (
                            <button key={path} onClick={() => toggle(path)}
                              style={{ padding: '4px 11px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', border: on ? '1px solid #10b981' : '1px solid #d1d5db', background: on ? '#ecfdf5' : '#fff', color: on ? '#047857' : '#6b7280' }}>
                              {on ? '✓ ' : ''}{label}
                            </button>
                          );
                        });
                      })()}
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#9ca3af', marginTop: '5px' }}>Settings (Admin) is always reachable. Un-whitelisted pages still lock, but the screen is a see-through blur — the live view is visible; only actions need the PIN.</div>
                  </div>
                  {/* Owner/admin's OWN Approval PIN — they aren't in the Staff list, so set it here.
                      This is the APPROVAL PIN (unlock terminal + authorize completed-order edits),
                      separate from the Login PIN (below) used to log into the app without OTP. */}
                  <div style={{ borderTop: '1px dashed #e2e8f0', paddingTop: '10px', marginTop: '2px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '12px', color: '#374151', fontWeight: 700 }}>🔒 Your Approval PIN:</span>
                      {approvalPinStatus.pinEnabled && (
                        <span style={{ fontSize: '11.5px', fontWeight: 700, color: '#15803d', background: '#dcfce7', border: '1px solid #bbf7d0', borderRadius: '999px', padding: '3px 10px' }}>✓ PIN set</span>
                      )}
                      <input type="text" inputMode="numeric" value={myTerminalPin} maxLength={8}
                        onChange={(e) => setMyTerminalPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                        placeholder={approvalPinStatus.pinEnabled ? 'New PIN' : '4–8 digits'}
                        style={{ width: '120px', padding: '6px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '14px', letterSpacing: '3px', textAlign: 'center' }} />
                      <button onClick={saveMyTerminalPin} disabled={savingMyPin || myTerminalPin.length < 4}
                        style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', cursor: (savingMyPin || myTerminalPin.length < 4) ? 'not-allowed' : 'pointer', color: '#fff', background: (savingMyPin || myTerminalPin.length < 4) ? '#c4b5fd' : '#7c3aed', fontSize: '12.5px', fontWeight: 700 }}>
                        {savingMyPin ? 'Saving…' : (approvalPinStatus.pinEnabled ? 'Update PIN' : 'Set Approval PIN')}
                      </button>
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#9ca3af', marginTop: '4px' }}>
                      {approvalPinStatus.pinEnabled
                        ? 'Your Approval PIN is set — use it to unlock the terminal and authorize completed-order edits. Type a new one above and press Update PIN to change it. (Separate from your Login PIN.)'
                        : 'This is your Approval PIN — used to unlock the terminal and authorize completed-order edits (not for logging in). Each owner/admin/staff has their own. Set it before you rely on the lock.'}
                    </div>
                  </div>
                  <div style={{ fontSize: '10.5px', color: '#94a3b8' }}>Each staff gets a PIN when created (shown once). Change or disable PINs from the Staff section (🔒 button on each staff).</div>
                </div>
              )}
            </div>

            {/* Role Landing Pages */}
            <div style={{ marginBottom: '16px', padding: '14px', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button onClick={() => setPosSettings(prev => ({ ...prev, roleLandingEnabled: !prev.roleLandingEnabled }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                  {posSettings.roleLandingEnabled ? <FaToggleOn size={28} color="#0ea5e9" /> : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151' }}>🎯 Role Landing Page</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Send each role to the page they work on right after login (e.g. cashier → Billing, waiter → Tables).</div>
                </div>
              </div>
              {posSettings.roleLandingEnabled && (
                <div style={{ marginLeft: '38px', marginTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {[
                    { role: 'cashier', label: 'Cashier' },
                    { role: 'waiter', label: 'Waiter' },
                    { role: 'captain', label: 'Captain' },
                    { role: 'manager', label: 'Manager' },
                    { role: 'employee', label: 'Employee' },
                    // + this restaurant's own staff roles (biller, director, chef …)
                    ...allRoles.filter(r => !['owner', 'admin', 'cashier', 'waiter', 'captain', 'manager', 'employee'].includes(r))
                      .map(r => ({ role: r, label: r.replace(/\b\w/g, c => c.toUpperCase()) })),
                  ].map(({ role, label }) => (
                    <div key={role} style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <span style={{ fontSize: '12.5px', color: '#374151', fontWeight: 600, width: '84px' }}>{label}</span>
                      <select
                        value={(posSettings.roleLandingPages?.[role] === '/orders' ? '/orderhistory' : posSettings.roleLandingPages?.[role]) || ''}
                        onChange={(e) => setPosSettings(prev => ({ ...prev, roleLandingPages: { ...(prev.roleLandingPages || {}), [role]: e.target.value } }))}
                        style={{ flex: 1, maxWidth: '220px', padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                        <option value="">Default (Home)</option>
                        <option value="/dashboard">Billing / Dashboard</option>
                        <option value="/tables">Tables</option>
                        <option value="/orderhistory">Orders</option>
                        <option value="/kot">Kitchen (KOT)</option>
                        <option value="/menu">Menu</option>
                        <option value="/home">Home</option>
                      </select>
                    </div>
                  ))}
                  <div style={{ fontSize: '10.5px', color: '#94a3b8' }}>Staff still need page access for their landing page; otherwise they fall back to Home.</div>
                </div>
              )}
            </div>

            {/* Order Restore Window */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <div style={{ flex: 1 }}>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Order Restore Window (hours)</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>How long after cancellation an order can be restored</div>
                </div>
                <input
                  type="number"
                  min="1"
                  max="168"
                  value={posSettings.orderRestoreWindowHours || 24}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, orderRestoreWindowHours: parseInt(e.target.value) || 24 }))}
                  style={{
                    width: '80px', padding: '6px 10px', border: '1px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '13px', textAlign: 'center', backgroundColor: '#fafafa'
                  }}
                />
              </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* Customer Fields */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Customer Fields
              </label>

              {/* Customer Name */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideCustomerName: !prev.hideCustomerName }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideCustomerName
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Customer Name</span>
                <input
                  type="text"
                  placeholder="Customer Name"
                  value={posSettings.customerNameLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, customerNameLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>

              {/* Mobile Number */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideMobile: !prev.hideMobile }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideMobile
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Mobile Number</span>
                <input
                  type="text"
                  placeholder="Mobile Number"
                  value={posSettings.mobileLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, mobileLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>

              {/* Table Number */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, hideTableField: !prev.hideTableField }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.hideTableField
                    ? <FaToggleOff size={28} color="#d1d5db" />
                    : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151', minWidth: '90px' }}>Table Number</span>
                <input
                  type="text"
                  placeholder="Table No"
                  value={posSettings.tableLabel || ''}
                  onChange={(e) => setPosSettings(prev => ({ ...prev, tableLabel: e.target.value }))}
                  style={{
                    flex: 1,
                    padding: '6px 10px',
                    border: '1px solid #e5e7eb',
                    borderRadius: '8px',
                    fontSize: '13px',
                    backgroundColor: '#fafafa'
                  }}
                />
              </div>

              {/* Covers (number of guests) — #13 configurable customer window */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                <button type="button" onClick={() => setPosSettings(prev => ({ ...prev, showCovers: prev.showCovers === false ? true : false }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}>
                  {posSettings.showCovers === false ? <FaToggleOff size={28} color="#d1d5db" /> : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151' }}>Covers (number of guests)</span>
              </div>

              {/* Customer details before billing (Svadhaa ask) — off by default */}
              <div style={{ marginTop: '14px' }}>
                <span style={{ fontSize: '13px', color: '#374151', display: 'block', marginBottom: '6px' }}>Ask for customer details before billing</span>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {[['off', 'Off'], ['remind', 'Remind'], ['required', 'Required']].map(([val, label]) => {
                    const cur = ['remind', 'required'].includes(posSettings.customerDetailsPrompt) ? posSettings.customerDetailsPrompt : 'off';
                    const on = cur === val;
                    return (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setPosSettings(prev => ({ ...prev, customerDetailsPrompt: val }))}
                        style={{ padding: '6px 14px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, cursor: 'pointer', border: on ? '1px solid #ef4444' : '1px solid #e5e7eb', background: on ? '#fef2f2' : '#fff', color: on ? '#b91c1c' : '#374151' }}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p style={{ fontSize: '11px', color: '#6b7280', margin: '6px 0 0' }}>
                  {posSettings.customerDetailsPrompt === 'required'
                    ? `A bill can't be completed until the customer's ${posSettings.hideMobile ? 'name' : 'phone number'} is entered (web, Android and iPhone app).`
                    : posSettings.customerDetailsPrompt === 'remind'
                      ? 'When no customer details were entered, staff see a reminder before the bill is completed — they can add them or continue.'
                      : 'Bills can be completed without customer details.'}
                </p>
              </div>

              {/* Served by (MFC ask) — off by default */}
              <div style={{ marginTop: '14px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <button type="button" onClick={() => setPosSettings(prev => ({ ...prev, servedByPicker: !prev.servedByPicker }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}>
                    {posSettings.servedByPicker ? <FaToggleOn size={28} color="#ef4444" /> : <FaToggleOff size={28} color="#d1d5db" />}
                  </button>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Credit counter orders to a waiter (&quot;Served by&quot;)</span>
                </div>
                <p style={{ fontSize: '11px', color: '#6b7280', margin: '6px 0 0 38px' }}>
                  {posSettings.servedByPicker
                    ? 'Owner, manager and cashier logins see a small waiter icon on the order panel to pick who served the order — its sales count for that waiter in Staff Sales. Remembered on each terminal.'
                    : 'Off: orders count for whoever placed them (or the table\'s assigned server).'}
                </p>
              </div>

              {/* Kitchen Notes / Special Instructions — #13 */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                <button type="button" onClick={() => setPosSettings(prev => ({ ...prev, hideSpecialInstructions: !prev.hideSpecialInstructions }))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}>
                  {posSettings.hideSpecialInstructions ? <FaToggleOff size={28} color="#d1d5db" /> : <FaToggleOn size={28} color="#ef4444" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151' }}>Kitchen Notes (special instructions)</span>
              </div>

              {/* Move Order Between Tables */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, moveOrderEnabled: !prev.moveOrderEnabled }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.moveOrderEnabled
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Move Order Between Tables</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Allow staff to move orders from one table to another</div>
                </div>
              </div>

              {/* Auto-set table to Cleaning after payment */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, autoDirtyOnPayment: !prev.autoDirtyOnPayment }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.autoDirtyOnPayment
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Mark Table for Cleaning After Payment</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>When on, a table goes to “Cleaning” after the bill is paid (staff must free it) instead of becoming available immediately</div>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => setPosSettings(prev => ({ ...prev, enableScheduleOrder: !prev.enableScheduleOrder }))}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
              >
                {posSettings.enableScheduleOrder
                  ? <FaToggleOn size={28} color="#ef4444" />
                  : <FaToggleOff size={28} color="#d1d5db" />}
              </button>
              <div>
                <span style={{ fontSize: '13px', color: '#374151' }}>Schedule Order</span>
                <div style={{ fontSize: '11px', color: '#9ca3af' }}>Show schedule icon to allow orders to be placed for a future date/time</div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '12px' }}>
              <button
                type="button"
                onClick={() => setPosSettings(prev => ({ ...prev, showAssignStaff: !prev.showAssignStaff }))}
                style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
              >
                {posSettings.showAssignStaff
                  ? <FaToggleOn size={28} color="#ef4444" />
                  : <FaToggleOff size={28} color="#d1d5db" />}
              </button>
              <div>
                <span style={{ fontSize: '13px', color: '#374151' }}>Assign Staff to Orders</span>
                <div style={{ fontSize: '11px', color: '#9ca3af' }}>Show staff assignment field on the billing panel</div>
              </div>
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* Daily Diary — manager's anticipation & assessment + incidents (off by default) */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Daily Diary (manager)
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  aria-label="Turn the daily diary on or off"
                  onClick={() => setPosSettings(prev => ({ ...prev, dailyDiary: !prev.dailyDiary }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.dailyDiary
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Turn on the Daily Diary</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Each day the manager notes what they expect (target, focus, staffing) and how it went (rating, incidents like a quarrel, theft, great or low sales). Takes a few minutes; incidents and follow-ups show in the calendar.</div>
                </div>
              </div>
              {posSettings.dailyDiary && (() => {
                const picked = Array.isArray(posSettings.dailyDiaryRoles) ? posSettings.dailyDiaryRoles : ['manager'];
                return (
                  <div style={{ marginTop: '12px', paddingLeft: '38px' }}>
                    <div style={{ fontSize: '12px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Who can write the diary <span style={{ fontWeight: 400, color: '#9ca3af' }}>— owner &amp; admin always</span></div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                      {['manager', 'captain', 'supervisor', 'cashier', 'waiter', 'kitchen'].map(r => {
                        const on = picked.includes(r);
                        return (
                          <button key={r} type="button"
                            onClick={() => setPosSettings(prev => { const cur = Array.isArray(prev.dailyDiaryRoles) ? prev.dailyDiaryRoles : ['manager']; return { ...prev, dailyDiaryRoles: on ? cur.filter(x => x !== r) : [...cur, r] }; })}
                            style={{ padding: '5px 12px', borderRadius: '999px', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer', textTransform: 'capitalize', border: `1px solid ${on ? '#ef4444' : '#e5e7eb'}`, background: on ? '#fef2f2' : '#fff', color: on ? '#b91c1c' : '#4b5563' }}>
                            {on ? '✓ ' : ''}{r}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>

            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* Voice Ticket — speak an order, check it, print it in the kitchen (off by default) */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Voice Ticket (speak orders)
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  aria-label="Turn Voice Ticket on or off"
                  onClick={() => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), enabled: !prev.voiceTicket?.enabled } }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.voiceTicket?.enabled
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>Turn on Voice Ticket</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Staff tap the mic, say the whole order (table or to-go name, items, “no lettuce”), check the ticket and send it to the kitchen printer. Adds “Voice Ticket” to the menu.</div>
                </div>
              </div>
              {posSettings.voiceTicket?.enabled && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px', paddingLeft: '38px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <button
                      type="button"
                      aria-label="Ask who is taking the order"
                      onClick={() => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), askServer: !prev.voiceTicket?.askServer } }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.voiceTicket?.askServer
                        ? <FaToggleOn size={24} color="#ef4444" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <span style={{ fontSize: '13px', color: '#374151' }}>Shared tablet — ask “who’s taking it?” on each order</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <button
                      type="button"
                      aria-label="Show Voice as a tab in the phone app"
                      onClick={() => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), showTab: !prev.voiceTicket?.showTab } }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.voiceTicket?.showTab
                        ? <FaToggleOn size={24} color="#ef4444" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <span style={{ fontSize: '13px', color: '#374151' }}>Show “Voice” as a bottom tab in the phone / tablet app (otherwise it is under More)</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <button
                      type="button"
                      aria-label="Hands-free listening"
                      onClick={() => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), handsFree: prev.voiceTicket?.handsFree === false } }))}
                      style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    >
                      {posSettings.voiceTicket?.handsFree !== false
                        ? <FaToggleOn size={24} color="#ef4444" />
                        : <FaToggleOff size={24} color="#d1d5db" />}
                    </button>
                    <span style={{ fontSize: '13px', color: '#374151' }}>Hands-free — keep listening, change the order by voice, ask questions; “that’s it” sends (3 s to undo)</span>
                  </div>
                  {posSettings.voiceTicket?.handsFree !== false && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '13px', color: '#374151', minWidth: '210px' }}>Answers</span>
                      <select value={posSettings.voiceTicket?.replies || 'text'}
                        onChange={(e) => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), replies: e.target.value } }))}
                        style={{ padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                        <option value="text">Show on screen</option>
                        <option value="voice">Show and speak out loud (device voice, no extra cost)</option>
                        <option value="off">Off</option>
                      </select>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13px', color: '#374151', minWidth: '210px' }}>After the ticket is sent</span>
                    <select value={posSettings.voiceTicket?.afterSend || 'keep_open'}
                      onChange={(e) => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), afterSend: e.target.value } }))}
                      style={{ padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                      <option value="keep_open">Keep the order open — bill it later in DineOpen</option>
                      <option value="mark_served">Mark it served — kitchen tickets only (payment taken elsewhere)</option>
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '13px', color: '#374151', minWidth: '210px' }}>Language staff speak</span>
                    <select value={posSettings.voiceTicket?.language || 'auto'}
                      onChange={(e) => setPosSettings(prev => ({ ...prev, voiceTicket: { ...(prev.voiceTicket || {}), language: e.target.value } }))}
                      style={{ padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                      <option value="auto">Detect automatically</option>
                      <option value="en">English</option>
                      <option value="es">Spanish</option>
                      <option value="hi">Hindi</option>
                      <option value="ta">Tamil</option>
                      <option value="ar">Arabic</option>
                      <option value="fr">French</option>
                      <option value="pt">Portuguese</option>
                      <option value="sw">Swahili</option>
                    </select>
                  </div>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>Save, then open Voice Ticket from the menu. Staff need “Voice Ticket” in their permissions (on by default).</div>
                </div>
              )}
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* KOT Settings */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                KOT / Kitchen Display
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({ ...prev, showPriceOnKot: !prev.showPriceOnKot }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.showPriceOnKot
                    ? <FaToggleOn size={28} color="#ef4444" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <span style={{ fontSize: '13px', color: '#374151' }}>Show Price on KOT</span>
              </div>
              {/* Kitchen screen "Done" + who may close / cancel from the kitchen (defaults = how it always worked) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px', color: '#374151', minWidth: '210px' }}>Kitchen screen “Done” button</span>
                  <select value={posSettings.kitchenDoneAction || 'auto'}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, kitchenDoneAction: e.target.value }))}
                    style={{ padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                    <option value="auto">Automatic — closes the bill if they can take payment, else marks served</option>
                    <option value="complete">Always closes the bill</option>
                    <option value="served">Only marks served (cashier closes the bill)</option>
                  </select>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '13px', color: '#374151', minWidth: '210px' }}>Closing / cancelling from the kitchen</span>
                  <select value={posSettings.kitchenStatusRule || 'log'}
                    onChange={(e) => setPosSettings(prev => ({ ...prev, kitchenStatusRule: e.target.value }))}
                    style={{ padding: '7px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px', background: '#fff' }}>
                    <option value="log">Allowed for kitchen staff (recorded)</option>
                    <option value="permission">Needs “Complete bill” / “Cancel” permission</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Divider */}
            <div style={{ borderTop: '1px solid #f3e8f0', margin: '20px 0' }} />

            {/* Payment Methods */}
            <div style={{ marginBottom: '20px' }}>
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '12px', display: 'block' }}>
                Payment Methods
              </label>

              {(() => {
                const methods = Array.isArray(posSettings.paymentMethods)
                  ? posSettings.paymentMethods
                  : [
                      { id: 'cash', label: 'Cash', enabled: true },
                      { id: 'upi', label: 'UPI', enabled: !posSettings.hideUPI },
                      { id: 'card', label: 'Card', enabled: !posSettings.hideCard },
                    ];
                const builtInIds = ['cash', 'upi', 'card'];
                return methods.map((pm) => {
                  const isCash = pm.id === 'cash';
                  const isBuiltIn = builtInIds.includes(pm.id);
                  return (
                    <div key={pm.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                      {isCash ? (
                        <FaToggleOn size={28} color="#9ca3af" style={{ opacity: 0.5 }} />
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setPosSettings(prev => {
                              const list = Array.isArray(prev.paymentMethods) ? [...prev.paymentMethods] : [
                                { id: 'cash', label: 'Cash', enabled: true },
                                { id: 'upi', label: 'UPI', enabled: !prev.hideUPI },
                                { id: 'card', label: 'Card', enabled: !prev.hideCard },
                              ];
                              const i = list.findIndex(m => m.id === pm.id);
                              if (i >= 0) list[i] = { ...list[i], enabled: !list[i].enabled };
                              return { ...prev, paymentMethods: list };
                            });
                          }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                        >
                          {pm.enabled ? <FaToggleOn size={28} color="#ef4444" /> : <FaToggleOff size={28} color="#d1d5db" />}
                        </button>
                      )}
                      <span style={{ fontSize: '13px', color: '#374151' }}>{pm.label}</span>
                      {isCash && <span style={{ fontSize: '11px', color: '#9ca3af' }}>(always enabled)</span>}
                      {!isBuiltIn && (
                        <button
                          type="button"
                          onClick={() => {
                            setPosSettings(prev => {
                              const list = (Array.isArray(prev.paymentMethods) ? prev.paymentMethods : []).filter(m => m.id !== pm.id);
                              const updates = { ...prev, paymentMethods: list };
                              if (prev.defaultPaymentMethod === pm.id) updates.defaultPaymentMethod = 'cash';
                              return updates;
                            });
                          }}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: '#ef4444' }}
                        >
                          <FaTrash size={12} />
                        </button>
                      )}
                    </div>
                  );
                });
              })()}

              {/* Add custom payment method */}
              <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
                <input
                  type="text"
                  placeholder="Add method (e.g. Paytm)"
                  id="newPaymentMethodInput"
                  style={{
                    flex: 1, padding: '6px 10px', border: '1px solid #e5e7eb',
                    borderRadius: '8px', fontSize: '12px', backgroundColor: '#fafafa'
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const label = e.target.value.trim();
                      if (!label) return;
                      const id = label.toLowerCase().replace(/\s+/g, '_');
                      setPosSettings(prev => {
                        const list = Array.isArray(prev.paymentMethods) ? [...prev.paymentMethods] : [
                          { id: 'cash', label: 'Cash', enabled: true },
                          { id: 'upi', label: 'UPI', enabled: !prev.hideUPI },
                          { id: 'card', label: 'Card', enabled: !prev.hideCard },
                        ];
                        if (list.some(m => m.id === id)) return prev;
                        list.push({ id, label, enabled: true });
                        return { ...prev, paymentMethods: list };
                      });
                      e.target.value = '';
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={() => {
                    const input = document.getElementById('newPaymentMethodInput');
                    const label = input?.value?.trim();
                    if (!label) return;
                    const id = label.toLowerCase().replace(/\s+/g, '_');
                    setPosSettings(prev => {
                      const list = Array.isArray(prev.paymentMethods) ? [...prev.paymentMethods] : [
                        { id: 'cash', label: 'Cash', enabled: true },
                        { id: 'upi', label: 'UPI', enabled: !prev.hideUPI },
                        { id: 'card', label: 'Card', enabled: !prev.hideCard },
                      ];
                      if (list.some(m => m.id === id)) return prev;
                      list.push({ id, label, enabled: true });
                      return { ...prev, paymentMethods: list };
                    });
                    if (input) input.value = '';
                  }}
                  style={{
                    padding: '6px 12px', borderRadius: '8px', fontSize: '12px', fontWeight: '600',
                    border: '1px solid #e5e7eb', background: 'white', color: '#374151', cursor: 'pointer'
                  }}
                >
                  + Add
                </button>
              </div>

              {/* Default Payment Method */}
              <label style={{ fontSize: '12px', fontWeight: '600', color: '#6b7280', marginBottom: '6px', display: 'block' }}>
                Default Payment Method
              </label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                {(Array.isArray(posSettings.paymentMethods)
                  ? posSettings.paymentMethods
                  : [
                      { id: 'cash', label: 'Cash', enabled: true },
                      ...(!posSettings.hideUPI ? [{ id: 'upi', label: 'UPI', enabled: true }] : []),
                      ...(!posSettings.hideCard ? [{ id: 'card', label: 'Card', enabled: true }] : []),
                    ]
                ).filter(pm => pm.enabled).map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setPosSettings(prev => ({ ...prev, defaultPaymentMethod: pm.id }))}
                    style={{
                      padding: '6px 14px',
                      borderRadius: '8px',
                      fontSize: '12px',
                      fontWeight: '600',
                      border: (posSettings.defaultPaymentMethod || 'cash') === pm.id ? '1px solid #111827' : '1px solid #e5e7eb',
                      background: (posSettings.defaultPaymentMethod || 'cash') === pm.id ? '#111827' : 'white',
                      color: (posSettings.defaultPaymentMethod || 'cash') === pm.id ? 'white' : '#374151',
                      cursor: 'pointer',
                      transition: 'all 0.2s'
                    }}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Save Button */}
            <button
              type="button"
              disabled={posSettingsSaving || !selectedRestaurant}
              onClick={handleSaveDashboardSettings}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '10px',
                fontWeight: '600',
                fontSize: '14px',
                border: 'none',
                background: posSettingsSaving ? '#e5e7eb' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: posSettingsSaving ? '#9ca3af' : 'white',
                cursor: posSettingsSaving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                boxShadow: posSettingsSaving ? 'none' : '0 4px 12px rgba(239,68,68,0.25)',
                transition: 'all 0.2s'
              }}
            >
              {posSettingsSaving ? <FaSpinner className="animate-spin" size={14} /> : <FaSave size={14} />}
              {posSettingsSaving ? 'Saving...' : 'Save Dashboard Settings'}
            </button>
          </div>

          {/* PIN Login Security Card */}
          <div style={{
            gridColumn: '1 / -1',
            backgroundColor: 'white',
            borderRadius: '16px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
            padding: isMobile ? '16px' : '24px',
            border: '1px solid #f1f5f9'
          }}>
            {/* Card Header */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '20px' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: pinStatus.pinEnabled ? 'linear-gradient(135deg, #10b981, #059669)' : 'linear-gradient(135deg, #6b7280, #4b5563)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FaKey size={17} color="white" />
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <h2 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', margin: 0 }}>Login PIN</h2>
                  <span style={{
                    padding: '2px 10px',
                    borderRadius: '20px',
                    fontSize: '11px',
                    fontWeight: '600',
                    backgroundColor: pinStatus.pinEnabled ? '#ecfdf5' : '#f3f4f6',
                    color: pinStatus.pinEnabled ? '#059669' : '#6b7280',
                    border: `1px solid ${pinStatus.pinEnabled ? '#a7f3d0' : '#e5e7eb'}`
                  }}>
                    {pinStatus.pinEnabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                <p style={{ color: '#6b7280', margin: '2px 0 0 0', fontSize: '13px' }}>
                  Backup login when OTP doesn&apos;t arrive
                </p>
              </div>
            </div>

            {/* PIN Message */}
            {pinMessage.text && (
              <div style={{
                padding: '10px 14px',
                borderRadius: '10px',
                marginBottom: '16px',
                fontSize: '13px',
                fontWeight: '500',
                backgroundColor: pinMessage.type === 'error' ? '#fef2f2' : '#ecfdf5',
                color: pinMessage.type === 'error' ? '#dc2626' : '#059669',
                border: `1px solid ${pinMessage.type === 'error' ? '#fecaca' : '#a7f3d0'}`
              }}>
                {pinMessage.text}
              </div>
            )}

            {/* PIN Not Set State */}
            {!pinStatus.pinEnabled && pinFormMode === 'idle' && (
              <div>
                <p style={{ fontSize: '13px', color: '#6b7280', margin: '0 0 16px 0', lineHeight: '1.5' }}>
                  Set a 5-10 digit PIN as a backup login method. When OTP doesn&apos;t arrive, you can log in using your phone number or email along with this PIN. <b>This is separate from your Approval PIN</b> (in POS Settings), which unlocks the terminal and authorizes completed-order edits.
                </p>
                <button
                  onClick={() => { setPinFormMode('set'); setPinMessage({ type: '', text: '' }); setPinFormData({ currentPin: '', newPin: '', confirmPin: '' }); }}
                  style={{
                    padding: '10px 20px',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    border: 'none',
                    borderRadius: '10px',
                    fontWeight: '600',
                    fontSize: '13px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    boxShadow: '0 2px 8px rgba(239,68,68,0.25)',
                    transition: 'all 0.2s'
                  }}
                >
                  <FaKey size={12} /> Enable & Set PIN
                </button>
              </div>
            )}

            {/* PIN Enabled State */}
            {pinStatus.pinEnabled && pinFormMode === 'idle' && (
              <div>
                <p style={{ fontSize: '13px', color: '#059669', margin: '0 0 16px 0', fontWeight: '500' }}>
                  PIN login is active. You can use your phone/email + PIN to log in when OTP is unavailable.
                </p>
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <button
                    onClick={() => { setPinFormMode('change'); setPinMessage({ type: '', text: '' }); setPinFormData({ currentPin: '', newPin: '', confirmPin: '' }); }}
                    style={{
                      padding: '10px 20px',
                      background: 'linear-gradient(135deg, #3b82f6, #2563eb)',
                      color: 'white',
                      border: 'none',
                      borderRadius: '10px',
                      fontWeight: '600',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      boxShadow: '0 2px 8px rgba(59,130,246,0.25)',
                      transition: 'all 0.2s'
                    }}
                  >
                    <FaKey size={12} /> Change PIN
                  </button>
                  <button
                    onClick={() => { setPinFormMode('disable'); setPinMessage({ type: '', text: '' }); setPinFormData({ currentPin: '', newPin: '', confirmPin: '' }); }}
                    style={{
                      padding: '10px 20px',
                      backgroundColor: '#f3f4f6',
                      color: '#6b7280',
                      border: '1px solid #e5e7eb',
                      borderRadius: '10px',
                      fontWeight: '600',
                      fontSize: '13px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      transition: 'all 0.2s'
                    }}
                  >
                    Disable PIN
                  </button>
                </div>
              </div>
            )}

            {/* Set PIN Form */}
            {pinFormMode === 'set' && (
              <div style={{ maxWidth: '400px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>New PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.newPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, newPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Enter 5-10 digit PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ marginBottom: '18px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>Confirm PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.confirmPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, confirmPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Re-enter PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    onClick={handlePinSubmit}
                    disabled={pinSaving || pinFormData.newPin.length < 5}
                    style={{
                      padding: '10px 24px',
                      background: (pinSaving || pinFormData.newPin.length < 5) ? '#d1d5db' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white', border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '13px',
                      cursor: (pinSaving || pinFormData.newPin.length < 5) ? 'not-allowed' : 'pointer',
                      display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                    }}
                  >
                    {pinSaving ? <FaSpinner className="animate-spin" size={12} /> : <FaSave size={12} />}
                    {pinSaving ? 'Saving...' : 'Set PIN'}
                  </button>
                  <button
                    onClick={() => { setPinFormMode('idle'); setPinMessage({ type: '', text: '' }); }}
                    style={{
                      padding: '10px 20px', backgroundColor: '#f3f4f6', color: '#6b7280',
                      border: '1px solid #e5e7eb', borderRadius: '10px', fontWeight: '500', fontSize: '13px', cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Change PIN Form */}
            {pinFormMode === 'change' && (
              <div style={{ maxWidth: '400px' }}>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>Current PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.currentPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, currentPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Enter current PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#3b82f6'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ marginBottom: '14px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>New PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.newPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, newPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Enter new 5-10 digit PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#3b82f6'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ marginBottom: '18px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>Confirm New PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.confirmPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, confirmPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Re-enter new PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#3b82f6'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    onClick={handlePinSubmit}
                    disabled={pinSaving || pinFormData.currentPin.length < 5 || pinFormData.newPin.length < 5}
                    style={{
                      padding: '10px 24px',
                      background: (pinSaving || pinFormData.currentPin.length < 5 || pinFormData.newPin.length < 5) ? '#d1d5db' : 'linear-gradient(135deg, #3b82f6, #2563eb)',
                      color: 'white', border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '13px',
                      cursor: (pinSaving || pinFormData.currentPin.length < 5 || pinFormData.newPin.length < 5) ? 'not-allowed' : 'pointer',
                      display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                    }}
                  >
                    {pinSaving ? <FaSpinner className="animate-spin" size={12} /> : <FaSave size={12} />}
                    {pinSaving ? 'Saving...' : 'Change PIN'}
                  </button>
                  <button
                    onClick={() => { setPinFormMode('idle'); setPinMessage({ type: '', text: '' }); }}
                    style={{
                      padding: '10px 20px', backgroundColor: '#f3f4f6', color: '#6b7280',
                      border: '1px solid #e5e7eb', borderRadius: '10px', fontWeight: '500', fontSize: '13px', cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {/* Disable PIN Form */}
            {pinFormMode === 'disable' && (
              <div style={{ maxWidth: '400px' }}>
                <p style={{ fontSize: '13px', color: '#dc2626', margin: '0 0 14px 0', fontWeight: '500' }}>
                  Enter your current PIN to disable PIN login.
                </p>
                <div style={{ marginBottom: '18px' }}>
                  <label style={{ display: 'block', fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px' }}>Current PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={pinFormData.currentPin}
                    onChange={(e) => setPinFormData({ ...pinFormData, currentPin: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    placeholder="Enter current PIN"
                    maxLength={10}
                    style={{
                      width: '100%', padding: '12px 14px', border: '1px solid #e5e7eb', borderRadius: '10px',
                      fontSize: '14px', outline: 'none', backgroundColor: '#f9fafb', letterSpacing: '3px',
                      transition: 'border-color 0.2s'
                    }}
                    onFocus={(e) => { e.target.style.borderColor = '#ef4444'; e.target.style.backgroundColor = '#fff'; }}
                    onBlur={(e) => { e.target.style.borderColor = '#e5e7eb'; e.target.style.backgroundColor = '#f9fafb'; }}
                  />
                </div>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button
                    onClick={handlePinSubmit}
                    disabled={pinSaving || pinFormData.currentPin.length < 5}
                    style={{
                      padding: '10px 24px',
                      background: (pinSaving || pinFormData.currentPin.length < 5) ? '#d1d5db' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                      color: 'white', border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '13px',
                      cursor: (pinSaving || pinFormData.currentPin.length < 5) ? 'not-allowed' : 'pointer',
                      display: 'flex', alignItems: 'center', gap: '6px', transition: 'all 0.2s'
                    }}
                  >
                    {pinSaving ? <FaSpinner className="animate-spin" size={12} /> : null}
                    {pinSaving ? 'Disabling...' : 'Disable PIN'}
                  </button>
                  <button
                    onClick={() => { setPinFormMode('idle'); setPinMessage({ type: '', text: '' }); }}
                    style={{
                      padding: '10px 20px', backgroundColor: '#f3f4f6', color: '#6b7280',
                      border: '1px solid #e5e7eb', borderRadius: '10px', fontWeight: '500', fontSize: '13px', cursor: 'pointer'
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Features Toggle Section */}
      {activeTab === 'billing-settings' && !(loading && restaurants.length === 0) && (
        <div>
          {/* Compact Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '16px',
            maxWidth: '720px',
            margin: '0 auto 16px'
          }}>
            <h2 style={{ fontSize: '15px', fontWeight: 700, color: '#1e293b', margin: 0 }}>Billing Settings</h2>
            <button
              onClick={handleSaveBillingSettings}
              disabled={billingSaving || billingLoading}
              style={{
                padding: '7px 18px',
                background: billingSaving ? '#e5e7eb' : '#dc2626',
                color: billingSaving ? '#9ca3af' : 'white',
                border: 'none',
                borderRadius: '8px',
                fontWeight: '600',
                fontSize: '12px',
                cursor: billingSaving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                transition: 'all 0.2s'
              }}
            >
              {billingSaving ? <FaSpinner className="animate-spin" size={10} /> : <FaSave size={10} />}
              {billingSaving ? 'Saving...' : 'Save'}
            </button>
          </div>

          {billingMessage.text && (
            <div style={{
              padding: '8px 14px',
              borderRadius: '8px',
              marginBottom: '12px',
              fontSize: '12px',
              fontWeight: '500',
              maxWidth: '720px',
              margin: '0 auto 12px',
              backgroundColor: billingMessage.type === 'error' ? '#fef2f2' : '#ecfdf5',
              color: billingMessage.type === 'error' ? '#dc2626' : '#059669',
              border: `1px solid ${billingMessage.type === 'error' ? '#fecaca' : '#a7f3d0'}`
            }}>
              {billingMessage.text}
            </div>
          )}

          {billingLoading ? (
            <div style={{ display: 'flex', justifyContent: 'center', padding: '40px 0' }}>
              <FaSpinner className="animate-spin" size={20} color="#dc2626" />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1px', background: '#e5e7eb', borderRadius: '10px', overflow: 'hidden', maxWidth: '720px', margin: '0 auto' }}>

              {(() => {
                const renderRoleChips = (settingKey, label = 'Who can use this?') => (
                  <div style={{ marginTop: '8px' }}>
                    <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '5px' }}>{label}</label>
                    <div style={{ display: 'flex', gap: '5px', flexWrap: 'wrap' }}>
                      {allRoles.map(role => {
                        const roles = billingSettings[settingKey] || [];
                        const isAll = roles.length === 0;
                        const isSelected = isAll || roles.includes(role);
                        return (
                          <button key={role} onClick={(e) => {
                            e.stopPropagation();
                            if (isAll) {
                              updateBillingSetting(settingKey, allRoles.filter(r => r !== role));
                            } else {
                              const current = billingSettings[settingKey] || [];
                              const updated = isSelected ? current.filter(r => r !== role) : [...current, role];
                              updateBillingSetting(settingKey, updated.length === allRoles.length ? [] : (updated.length > 0 ? updated : []));
                            }
                          }}
                          style={{
                            padding: '4px 10px', borderRadius: '14px', fontSize: '11px', fontWeight: 600,
                            border: isSelected ? '1px solid #111827' : '1px solid #d1d5db',
                            backgroundColor: isSelected ? '#111827' : 'white',
                            color: isSelected ? 'white' : '#6b7280',
                            cursor: 'pointer', textTransform: 'capitalize', transition: 'all 0.15s'
                          }}>{role}</button>
                        );
                      })}
                    </div>
                    {(!billingSettings[settingKey] || billingSettings[settingKey].length === 0) && (
                      <p style={{ fontSize: '9px', color: '#94a3b8', margin: '4px 0 0 0' }}>All roles — click a role to restrict</p>
                    )}
                  </div>
                );
                const billingFeatures = [
                  {
                    key: 'serviceChargeEnabled',
                    name: 'Service Charge',
                    desc: 'Auto-add % charge to bills',
                    icon: FaConciergeBell,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <div style={{ width: '80px' }}>
                            <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '3px' }}>Rate %</label>
                            <input type="number" min="0" max="100" value={billingSettings.serviceChargeRate}
                              onChange={(e) => updateBillingSetting('serviceChargeRate', Number(e.target.value))}
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', outline: 'none' }}
                            />
                          </div>
                          <div style={{ flex: 1 }}>
                            <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '3px' }}>Bill label</label>
                            <input type="text" value={billingSettings.serviceChargeLabel}
                              onChange={(e) => updateBillingSetting('serviceChargeLabel', e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              style={{ width: '100%', padding: '5px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', outline: 'none' }}
                            />
                          </div>
                        </div>
                        {/* Dashboard toggle options */}
                        <div style={{ marginTop: '10px', padding: '8px 10px', background: '#f8fafc', borderRadius: '8px', border: '1px solid #e2e8f0' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', cursor: 'pointer' }}
                            onClick={(e) => { e.stopPropagation(); updateBillingSetting('serviceChargeShowOnDashboard', !billingSettings.serviceChargeShowOnDashboard); }}>
                            <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>Show toggle on POS Dashboard</span>
                            <div style={{
                              width: '30px', height: '16px', borderRadius: '8px',
                              background: billingSettings.serviceChargeShowOnDashboard ? '#16a34a' : '#cbd5e1',
                              position: 'relative', transition: 'background 0.2s'
                            }}>
                              <div style={{
                                width: '12px', height: '12px', borderRadius: '50%',
                                background: 'white', position: 'absolute', top: '2px',
                                left: billingSettings.serviceChargeShowOnDashboard ? '16px' : '2px',
                                transition: 'left 0.2s', boxShadow: '0 1px 2px rgba(0,0,0,0.15)'
                              }} />
                            </div>
                          </div>
                          {billingSettings.serviceChargeShowOnDashboard && (
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid #e2e8f0', cursor: 'pointer' }}
                              onClick={(e) => { e.stopPropagation(); updateBillingSetting('serviceChargeAllowRateEdit', !billingSettings.serviceChargeAllowRateEdit); }}>
                              <span style={{ fontSize: '11px', fontWeight: 600, color: '#475569' }}>Allow rate edit on Dashboard</span>
                              <div style={{
                                width: '30px', height: '16px', borderRadius: '8px',
                                background: billingSettings.serviceChargeAllowRateEdit ? '#16a34a' : '#cbd5e1',
                                position: 'relative', transition: 'background 0.2s'
                              }}>
                                <div style={{
                                  width: '12px', height: '12px', borderRadius: '50%',
                                  background: 'white', position: 'absolute', top: '2px',
                                  left: billingSettings.serviceChargeAllowRateEdit ? '16px' : '2px',
                                  transition: 'left 0.2s', boxShadow: '0 1px 2px rgba(0,0,0,0.15)'
                                }} />
                              </div>
                            </div>
                          )}
                        </div>
                        {renderRoleChips('serviceChargeRoles', 'Who can toggle service charge?')}
                      </div>
                    )
                  },
                  {
                    key: 'roundOffEnabled',
                    name: 'Round-off',
                    desc: 'Round final amount',
                    icon: FaDivide,
                    expandedContent: (
                      <>
                      <div style={{ display: 'flex', gap: '6px', marginTop: '8px' }}>
                        {[1, 5, 10].map(val => (
                          <button key={val}
                            onClick={(e) => { e.stopPropagation(); updateBillingSetting('roundOffTo', val); }}
                            style={{
                              padding: '4px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer',
                              border: billingSettings.roundOffTo === val ? '1.5px solid #1e293b' : '1px solid #e5e7eb',
                              background: billingSettings.roundOffTo === val ? '#1e293b' : 'white',
                              color: billingSettings.roundOffTo === val ? 'white' : '#64748b'
                            }}
                          >{formatCurrency(val)}</button>
                        ))}
                      </div>
                      {renderRoleChips('roundOffRoles')}
                      </>
                    )
                  },
                  {
                    key: 'cashTenderingEnabled',
                    name: 'Cash Tendering',
                    desc: 'Change calculation',
                    icon: FaMoneyBillWave,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '4px' }}>Denominations</label>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                          {[10, 20, 50, 100, 200, 500, 1000, 2000].map(d => {
                            const active = billingSettings.denominations.includes(d);
                            return (
                              <button key={d}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  updateBillingSetting('denominations',
                                    active ? billingSettings.denominations.filter(x => x !== d)
                                      : [...billingSettings.denominations, d].sort((a, b) => a - b)
                                  );
                                }}
                                style={{
                                  padding: '3px 10px', borderRadius: '5px', fontSize: '11px', fontWeight: 600, cursor: 'pointer',
                                  border: active ? '1.5px solid #1e293b' : '1px solid #e5e7eb',
                                  background: active ? '#1e293b' : 'white',
                                  color: active ? 'white' : '#94a3b8'
                                }}
                              >{formatCurrency(d)}</button>
                            );
                          })}
                        </div>
                        {renderRoleChips('cashTenderingRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'splitPaymentEnabled',
                    name: 'Settlement Options',
                    desc: 'Split / multi-method settlement',
                    icon: FaCreditCard,
                    expandedContent: (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                        <label onClick={(e) => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: '#374151' }}>
                          <input type="checkbox" checked={billingSettings.settlementShowOnDashboard !== false}
                            onChange={(e) => updateBillingSetting('settlementShowOnDashboard', e.target.checked)}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '14px', height: '14px', accentColor: '#dc2626' }}
                          />
                          Show on Dashboard order summary
                        </label>
                        <label onClick={(e) => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: '#374151' }}>
                          <input type="checkbox" checked={billingSettings.settlementShowOnOrderHistory === true}
                            onChange={(e) => updateBillingSetting('settlementShowOnOrderHistory', e.target.checked)}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '14px', height: '14px', accentColor: '#dc2626' }}
                          />
                          Show on Order History &rarr; Complete flow
                        </label>
                        {!billingSettings.settlementShowOnDashboard && !billingSettings.settlementShowOnOrderHistory && (
                          <p style={{ fontSize: '11px', color: '#dc2626', margin: 0 }}>
                            Select at least one placement, otherwise Dashboard will be used by default.
                          </p>
                        )}
                        {renderRoleChips('splitPaymentRoles')}

                        {/* Settlement Methods Manager */}
                        <div onClick={(e) => e.stopPropagation()} style={{ borderTop: '1px solid #e5e7eb', paddingTop: '8px', marginTop: '4px' }}>
                          <div style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', marginBottom: '6px' }}>Payment Methods</div>
                          {(billingSettings.settlementMethods || []).map((method, idx) => (
                            <div key={method.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                              <input
                                type="checkbox"
                                checked={method.enabled !== false}
                                onChange={(e) => {
                                  const updated = [...billingSettings.settlementMethods];
                                  updated[idx] = { ...updated[idx], enabled: e.target.checked };
                                  updateBillingSetting('settlementMethods', updated);
                                }}
                                style={{ width: '14px', height: '14px', accentColor: '#dc2626' }}
                              />
                              <span style={{ fontSize: '12px', color: '#374151', flex: 1 }}>{method.label}</span>
                              {!['cash', 'card', 'upi'].includes(method.id) && (
                                <button
                                  onClick={() => {
                                    const updated = billingSettings.settlementMethods.filter((_, i) => i !== idx);
                                    updateBillingSetting('settlementMethods', updated);
                                  }}
                                  style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626', padding: '2px', fontSize: '11px', lineHeight: 1 }}
                                >
                                  ✕
                                </button>
                              )}
                            </div>
                          ))}
                          <div style={{ display: 'flex', gap: '4px', marginTop: '6px' }}>
                            <input
                              type="text"
                              placeholder="e.g. Check, Bank Transfer"
                              id="newSettlementMethod"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  const input = e.target;
                                  const label = input.value.trim();
                                  if (!label) return;
                                  const id = label.toLowerCase().replace(/\s+/g, '_');
                                  if ((billingSettings.settlementMethods || []).some(m => m.id === id)) return;
                                  updateBillingSetting('settlementMethods', [...(billingSettings.settlementMethods || []), { id, label, enabled: true }]);
                                  input.value = '';
                                }
                              }}
                              style={{ flex: 1, padding: '4px 8px', border: '1px solid #d1d5db', borderRadius: '5px', fontSize: '11px', outline: 'none' }}
                            />
                            <button
                              onClick={() => {
                                const input = document.getElementById('newSettlementMethod');
                                const label = input.value.trim();
                                if (!label) return;
                                const id = label.toLowerCase().replace(/\s+/g, '_');
                                if ((billingSettings.settlementMethods || []).some(m => m.id === id)) return;
                                updateBillingSetting('settlementMethods', [...(billingSettings.settlementMethods || []), { id, label, enabled: true }]);
                                input.value = '';
                              }}
                              style={{ padding: '4px 10px', background: '#2563eb', color: 'white', border: 'none', borderRadius: '5px', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}
                            >
                              Add
                            </button>
                          </div>
                        </div>
                      </div>
                    )
                  },
                  {
                    key: 'splitBillEnabled',
                    name: 'Split Bill',
                    desc: 'Divide order among guests',
                    icon: FaUsers,
                    expandedContent: (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                        <div onClick={(e) => e.stopPropagation()}>
                          <div style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280', marginBottom: '6px' }}>Default Split Method</div>
                          <div style={{ display: 'flex', gap: '4px' }}>
                            {[{ id: 'equal', label: 'Equal' }, { id: 'by-item', label: 'By Item' }, { id: 'by-amount', label: 'By Amount' }].map(m => (
                              <button key={m.id}
                                onClick={() => updateBillingSetting('splitBillDefaultMethod', m.id)}
                                style={{
                                  flex: 1, padding: '5px 8px', fontSize: '11px', fontWeight: 600, borderRadius: '6px', cursor: 'pointer', border: 'none',
                                  background: billingSettings.splitBillDefaultMethod === m.id ? '#0ea5e9' : '#f1f5f9',
                                  color: billingSettings.splitBillDefaultMethod === m.id ? '#fff' : '#64748b',
                                }}
                              >
                                {m.label}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div onClick={(e) => e.stopPropagation()} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280' }}>Max Guests</span>
                          <input type="number" min={2} max={20}
                            value={billingSettings.splitBillMaxGuests || 10}
                            onChange={(e) => updateBillingSetting('splitBillMaxGuests', Math.max(2, Math.min(20, Number(e.target.value) || 10)))}
                            style={{ width: '56px', padding: '4px 6px', border: '1px solid #d1d5db', borderRadius: '5px', fontSize: '12px', textAlign: 'center', outline: 'none' }}
                          />
                        </div>
                        {renderRoleChips('splitBillRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'tipsEnabled',
                    name: 'Tips',
                    desc: 'Tracked per staff',
                    icon: FaHandHoldingUsd,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <label style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600, display: 'block', marginBottom: '4px' }}>Tip presets</label>
                        <div style={{ display: 'flex', gap: '6px' }}>
                          {billingSettings.tipPresets.map((preset, idx) => (
                            <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
                              <input type="number" min="1" max="100" value={preset}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => {
                                  const newPresets = [...billingSettings.tipPresets];
                                  newPresets[idx] = Number(e.target.value);
                                  updateBillingSetting('tipPresets', newPresets);
                                }}
                                style={{ width: '48px', padding: '4px 6px', border: '1px solid #e5e7eb', borderRadius: '5px', fontSize: '12px', textAlign: 'center', outline: 'none' }}
                              />
                              <span style={{ fontSize: '11px', color: '#94a3b8' }}>%</span>
                            </div>
                          ))}
                        </div>
                        {renderRoleChips('tipsRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'partialPaymentEnabled',
                    name: 'Credit Book / Khatabook',
                    desc: 'Khata / credit tracking',
                    icon: FaReceipt,
                    expandedContent: renderRoleChips('partialPaymentRoles')
                  },
                  {
                    key: 'compVoidEnabled',
                    name: 'Comp / Void',
                    desc: 'With manager approval',
                    icon: FaGift,
                    expandedContent: (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                        <label onClick={(e) => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: '#374151' }}>
                          <input type="checkbox" checked={billingSettings.compVoidRequiresPin}
                            onChange={(e) => updateBillingSetting('compVoidRequiresPin', e.target.checked)}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '14px', height: '14px', accentColor: '#dc2626' }}
                          />
                          Require manager PIN
                        </label>
                        {billingSettings.compVoidRequiresPin && (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <FaLock size={9} style={{ color: '#94a3b8' }} />
                            <input type="password" value={billingSettings.managerPin}
                              onChange={(e) => updateBillingSetting('managerPin', e.target.value)}
                              onClick={(e) => e.stopPropagation()}
                              placeholder="4-6 digit PIN" maxLength={6}
                              style={{ width: '120px', padding: '4px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', outline: 'none', letterSpacing: '3px' }}
                            />
                          </div>
                        )}
                        {renderRoleChips('compVoidRoles')}
                      </div>
                    )
                  },
                  {
                    // Independent, always-reachable toggle (default OFF). Gates ONLY the
                    // "Remove sent item?" void prompt when editing a KOT-fired order — kept
                    // separate from Comp/Void so it can be turned on/off on its own.
                    key: 'voidRemoveRequiresPin',
                    name: 'Manager PIN to Remove Sent Items',
                    desc: 'Ask for a PIN when deleting a KOT-fired item',
                    icon: FaLock,
                    expandedContent: (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <FaLock size={9} style={{ color: '#94a3b8' }} />
                          <input type="password" value={billingSettings.managerPin}
                            onChange={(e) => updateBillingSetting('managerPin', e.target.value)}
                            onClick={(e) => e.stopPropagation()}
                            placeholder="4-6 digit PIN" maxLength={6}
                            style={{ width: '120px', padding: '4px 8px', border: '1px solid #e5e7eb', borderRadius: '6px', fontSize: '12px', outline: 'none', letterSpacing: '3px' }}
                          />
                        </div>
                        <div style={{ fontSize: '11px', color: '#94a3b8' }}>Uses the same PIN as Comp / Void.</div>
                      </div>
                    )
                  },
                  {
                    key: 'emailInvoiceEnabled',
                    name: 'Email Invoice',
                    desc: 'Auto-send invoice on bill completion',
                    icon: FaEnvelope,
                  },
                  {
                    key: 'whatsappBillingEnabled',
                    name: 'WhatsApp Bill',
                    desc: 'Auto-send invoice via WhatsApp after billing',
                    icon: FaPhone,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          If you connected your own WhatsApp number, send bills, order confirmations and statements from:
                        </p>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          {[['auto', 'Auto (own number, else DineOpen)'], ['own', 'Own number only'], ['dineopen', 'DineOpen number']].map(([v, l]) => {
                            const on = (billingSettings.whatsappSendFrom || 'auto') === v;
                            return (
                              <button key={v} type="button" onClick={(e) => { e.stopPropagation(); updateBillingSetting('whatsappSendFrom', v); }}
                                style={{ padding: '4px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: 600, cursor: 'pointer', border: on ? '1px solid #16a34a' : '1px solid #e5e7eb', background: on ? '#f0fdf4' : 'white', color: on ? '#166534' : '#374151' }}>
                                {l}
                              </button>
                            );
                          })}
                        </div>
                        <div style={{ fontSize: '11px', color: '#94a3b8', marginTop: '6px' }}>
                          Your own number needs Meta-approved message templates; until they&apos;re approved, Auto sends from DineOpen&apos;s number so customers still get them. Using DineOpen&apos;s shared number? Nothing changes for you.
                        </div>
                      </div>
                    )
                  },
                  {
                    key: 'whatsappOrderConfirmation',
                    name: 'WhatsApp Order Confirmation',
                    desc: 'Send the customer an "order confirmed" WhatsApp when an order with their phone number is placed',
                    icon: FaPhone,
                  },
                  {
                    key: 'refundsEnabled',
                    name: 'Refunds',
                    desc: 'Full or partial refunds',
                    icon: FaUndo,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <label onClick={(e) => e.stopPropagation()}
                          style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '12px', color: '#374151' }}>
                          <input type="checkbox" checked={billingSettings.refundsRequireApproval}
                            onChange={(e) => updateBillingSetting('refundsRequireApproval', e.target.checked)}
                            onClick={(e) => e.stopPropagation()}
                            style={{ width: '14px', height: '14px', accentColor: '#dc2626' }}
                          />
                          Require manager approval
                        </label>
                        {renderRoleChips('refundsRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'completeBillingEnabled',
                    name: 'Complete Billing',
                    desc: 'Control who can complete/settle bills',
                    icon: FaCheckCircle,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can use the Complete Billing button on the POS dashboard.
                        </p>
                        {renderRoleChips('completeBillingRoles')}
                        {/* Table cards for staff who can't complete bills (no Complete Bill access, or a role not
                            ticked above): keep the Bill button (default, as before), show Pre-bill, or hide it. */}
                        <div style={{ marginTop: '10px' }}>
                          <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                            On the Tables screen, staff who can&apos;t complete bills see:
                          </p>
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {[['bill', 'Bill button (as now)'], ['prebill', 'Print pre-bill instead'], ['hide', 'Nothing (hidden)']].map(([v, l]) => {
                              const on = (billingSettings.tableBillButtonNoAccess || 'bill') === v;
                              return (
                                <button key={v} type="button" onClick={() => updateBillingSetting('tableBillButtonNoAccess', v)}
                                  style={{ padding: '5px 10px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', border: `1px solid ${on ? '#6366f1' : '#e2e8f0'}`, background: on ? '#eef2ff' : '#fff', color: on ? '#4338ca' : '#475569' }}>
                                  {on ? '✓ ' : ''}{l}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )
                  },
                  {
                    key: 'billAndPrintEnabled',
                    name: 'Bill & Print',
                    desc: 'Control who can use Bill & Print',
                    icon: FaPrint,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can use the Bill & Print button. Requires Print Settings &gt; Save &amp; Print to be enabled.
                        </p>
                        {renderRoleChips('billAndPrintRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'preBillButton',
                    name: 'Pre-bill button',
                    desc: 'Print the amount for the customer before payment (no KOT, nothing saved)',
                    icon: FaPrint,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }} onClick={(e) => e.stopPropagation()}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Adds a Pre-bill button above Complete Billing on the POS. It prints the current order as a PRE-BILL (with your pre-bill footer); Complete Billing works as before. Show it for:
                        </p>
                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                          {[['takeaway', 'Takeaway'], ['delivery', 'Delivery'], ['dine-in', 'Dine-in']].map(([v, l]) => {
                            const cur = Array.isArray(billingSettings.preBillOrderTypes) ? billingSettings.preBillOrderTypes : ['takeaway', 'delivery'];
                            const on = cur.includes(v);
                            return (
                              <button key={v} type="button" data-testid={`prebill-type-${v}`}
                                onClick={(e) => { e.stopPropagation(); updateBillingSetting('preBillOrderTypes', on ? cur.filter(x => x !== v) : [...cur, v]); }}
                                style={{ padding: '5px 10px', borderRadius: '999px', fontSize: '11.5px', fontWeight: 600, cursor: 'pointer', border: `1px solid ${on ? '#6366f1' : '#e2e8f0'}`, background: on ? '#eef2ff' : 'white', color: on ? '#4338ca' : '#64748b' }}>
                                {on ? '✓ ' : ''}{l}
                              </button>
                            );
                          })}
                        </div>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>Who can use it (empty = everyone):</p>
                        {renderRoleChips('preBillRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'reprintKotEnabled',
                    name: 'KOT Re-print',
                    desc: 'Control who can re-print a KOT',
                    icon: FaPrint,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can re-print a KOT from Order History. Empty = everyone.
                        </p>
                        {renderRoleChips('reprintKotRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'reprintBillEnabled',
                    name: 'Bill Re-print',
                    desc: 'Control who can re-print a bill / pre-bill',
                    icon: FaPrint,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can re-print a bill or pre-bill from Order History. Empty = everyone.
                        </p>
                        {renderRoleChips('reprintBillRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'reprintAfterBillEnabled',
                    name: 'Re-print after billing is completed',
                    desc: 'Hide Print on billed orders for other roles',
                    icon: FaPrint,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Once a bill is completed, only these roles see Print (bill and KOT) and Download PDF for it in Order History. Owner and admin always can. Running orders are not affected. Empty = everyone.
                        </p>
                        {renderRoleChips('reprintAfterBillRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'saveKotEnabled',
                    name: 'Save KOT / Place Order button',
                    desc: 'Control who sees the Save KOT (Place Order) button',
                    icon: FaPrint,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Choose which roles see the Place Order (KOT) / Save KOT button on the POS dashboard. Empty = everyone.
                        </p>
                        {renderRoleChips('saveKotRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'paymentMethodEnabled',
                    name: 'Payment Methods',
                    desc: 'Control who can select payment method',
                    icon: FaCreditCard,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can see and change the payment method (Cash, Card, UPI, etc.) on the billing screen.
                        </p>
                        {renderRoleChips('paymentMethodRoles')}
                      </div>
                    )
                  },
                  {
                    key: 'orderStatusControl',
                    name: 'Order Status Control',
                    desc: 'Who can mark orders preparing / ready / served',
                    icon: FaConciergeBell,
                    alwaysOn: true,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: '0 0 6px 0' }}>
                          Restrict which roles can advance an order&apos;s kitchen status (Preparing → Ready → Served) from the Kitchen screen, the waiter app, or the cashier orders list. Ready orders show live on the Token Display. Leave all selected to allow any staff.
                        </p>
                        {renderRoleChips('orderStatusRoles', 'Who can advance order status?')}
                      </div>
                    )
                  },
                  {
                    key: 'useWebViewBilling',
                    name: 'WebView Billing',
                    desc: 'Web-based billing in mobile app',
                    icon: FaMobileAlt,
                    expandedContent: (
                      <div style={{ marginTop: '8px' }}>
                        <p style={{ fontSize: '11px', color: '#64748b', margin: 0 }}>
                          When enabled, the mobile app uses web-based billing with full features (offers, loyalty, multi-tier pricing, tips, split payment). Falls back to native billing when offline.
                        </p>
                      </div>
                    )
                  }
                ];

                return billingFeatures.map((feature) => {
                  const isEnabled = feature.alwaysOn || billingSettings[feature.key];
                  const IconComp = feature.icon;
                  return (
                    <div
                      key={feature.key}
                      style={{
                        backgroundColor: 'white',
                        padding: '12px 16px',
                        cursor: feature.alwaysOn ? 'default' : 'pointer',
                        transition: 'background 0.15s',
                      }}
                      onClick={() => !feature.alwaysOn && updateBillingSetting(feature.key, !isEnabled)}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{
                          width: '32px', height: '32px', borderRadius: '8px',
                          background: isEnabled ? '#1e293b' : '#f1f5f9',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          flexShrink: 0, transition: 'all 0.2s'
                        }}>
                          <IconComp size={13} color={isEnabled ? 'white' : '#94a3b8'} />
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <span style={{
                            fontSize: '13px', fontWeight: 600,
                            color: isEnabled ? '#1e293b' : '#94a3b8',
                            transition: 'color 0.2s'
                          }}>{feature.name}</span>
                          <span style={{ fontSize: '11px', color: '#b0b8c4', marginLeft: '8px' }}>{feature.desc}</span>
                        </div>
                        {!feature.alwaysOn && <div style={{
                          width: '36px', height: '20px', borderRadius: '10px',
                          background: isEnabled ? '#dc2626' : '#e2e8f0',
                          position: 'relative', transition: 'background 0.2s', flexShrink: 0
                        }}>
                          <div style={{
                            width: '16px', height: '16px', borderRadius: '50%',
                            background: 'white', position: 'absolute', top: '2px',
                            left: isEnabled ? '18px' : '2px',
                            transition: 'left 0.2s',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.15)'
                          }} />
                        </div>}
                      </div>
                      {isEnabled && feature.expandedContent && (
                        <div style={{ marginLeft: '44px', paddingTop: '4px' }}>
                          {feature.expandedContent}
                        </div>
                      )}
                    </div>
                  );
                });
              })()}

            </div>
          )}

          <p style={{ fontSize: '11px', color: '#b0b8c4', marginTop: '12px', maxWidth: '720px', margin: '12px auto 0' }}>
            Enabled features appear in the POS billing sidebar.
          </p>

          <StaffPerksSettings restaurantId={selectedRestaurant?.id} />
        </div>
      )}

      {activeTab === 'features' && !(loading && restaurants.length === 0) && (
        <div>
          {/* Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '24px',
            flexWrap: 'wrap',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FaToggleOn size={18} color="white" />
              </div>
              <div>
                <h2 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', margin: 0 }}>Features</h2>
                <p style={{ color: '#6b7280', margin: '2px 0 0 0', fontSize: '13px' }}>
                  Enable or disable sidebar navigation items
                </p>
              </div>
            </div>
            <button
              onClick={handleSaveFeatures}
              disabled={featuresSaving}
              style={{
                padding: '10px 24px',
                background: featuresSaving ? '#e5e7eb' : 'linear-gradient(135deg, #6366f1, #4f46e5)',
                color: featuresSaving ? '#9ca3af' : 'white',
                border: 'none',
                borderRadius: '10px',
                fontWeight: '600',
                fontSize: '13px',
                cursor: featuresSaving ? 'not-allowed' : 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                boxShadow: featuresSaving ? 'none' : '0 2px 8px rgba(99,102,241,0.3)',
                transition: 'all 0.2s'
              }}
            >
              {featuresSaving ? <FaSpinner className="animate-spin" size={12} /> : <FaSave size={12} />}
              {featuresSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>

          {/* Message */}
          {featuresMessage.text && (
            <div style={{
              padding: '10px 16px',
              borderRadius: '10px',
              marginBottom: '20px',
              fontSize: '13px',
              fontWeight: '500',
              backgroundColor: featuresMessage.type === 'error' ? '#fef2f2' : '#ecfdf5',
              color: featuresMessage.type === 'error' ? '#dc2626' : '#059669',
              border: `1px solid ${featuresMessage.type === 'error' ? '#fecaca' : '#a7f3d0'}`
            }}>
              {featuresMessage.text}
            </div>
          )}

          {/* Feature Cards Grid */}
          <div style={{
            display: 'grid',
            gridTemplateColumns: isMobile ? '1fr' : 'repeat(auto-fill, minmax(300px, 1fr))',
            gap: '16px'
          }}>
            {featureItems.map((feature) => {
              const isEnabled = !featureNotAllowed.includes(feature.id);
              const IconComponent = feature.icon;
              return (
                <div
                  key={feature.id}
                  onClick={() => toggleFeature(feature.id)}
                  style={{
                    backgroundColor: 'white',
                    borderRadius: '14px',
                    border: `1.5px solid ${isEnabled ? feature.color + '33' : '#e5e7eb'}`,
                    padding: '20px',
                    cursor: 'pointer',
                    transition: 'all 0.2s ease',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '16px',
                    boxShadow: isEnabled ? `0 2px 8px ${feature.color}15` : '0 1px 3px rgba(0,0,0,0.03)',
                    opacity: isEnabled ? 1 : 0.6
                  }}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = 'translateY(-2px)';
                    e.currentTarget.style.boxShadow = isEnabled ? `0 6px 20px ${feature.color}20` : '0 4px 12px rgba(0,0,0,0.06)';
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = 'translateY(0)';
                    e.currentTarget.style.boxShadow = isEnabled ? `0 2px 8px ${feature.color}15` : '0 1px 3px rgba(0,0,0,0.03)';
                  }}
                >
                  {/* Icon */}
                  <div style={{
                    width: '44px',
                    height: '44px',
                    borderRadius: '12px',
                    background: isEnabled ? `linear-gradient(135deg, ${feature.color}, ${feature.color}dd)` : '#f3f4f6',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                    transition: 'all 0.2s'
                  }}>
                    <IconComponent size={18} color={isEnabled ? 'white' : '#9ca3af'} />
                  </div>
                  {/* Text */}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3 style={{
                      fontSize: '14px',
                      fontWeight: '600',
                      color: isEnabled ? '#111827' : '#9ca3af',
                      margin: 0,
                      marginBottom: '2px',
                      transition: 'color 0.2s'
                    }}>
                      {feature.name}
                    </h3>
                    <p style={{
                      fontSize: '12px',
                      color: '#9ca3af',
                      margin: 0,
                      lineHeight: '1.4'
                    }}>
                      {feature.description}
                    </p>
                  </div>
                  {/* Toggle */}
                  <div style={{ flexShrink: 0 }}>
                    {isEnabled
                      ? <FaToggleOn size={28} style={{ color: feature.color, transition: 'color 0.2s' }} />
                      : <FaToggleOff size={28} style={{ color: '#d1d5db', transition: 'color 0.2s' }} />
                    }
                  </div>
                </div>
              );
            })}
          </div>

          {/* Info note */}
          <p style={{
            fontSize: '12px',
            color: '#9ca3af',
            marginTop: '20px',
            fontStyle: 'italic'
          }}>
            Disabled features will be hidden from the sidebar navigation. Home, Admin, and Profile are always visible.
          </p>

          {/* Bar Inventory & Discount Approval Settings */}
          <div style={{ marginTop: '32px', borderTop: '1px solid #e5e7eb', paddingTop: '24px' }}>
            <h3 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', marginBottom: '16px' }}>Advanced Feature Settings</h3>
            <BarInventorySettings restaurantId={selectedRestaurant?.id} />
            <SharedInventorySettings restaurantId={selectedRestaurant?.id} />
            <DiscountApprovalSettings restaurantId={selectedRestaurant?.id} />
          </div>
        </div>
      )}

      {/* Tax & Business Identity Section */}
      {activeTab === 'tax' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <TaxAndBusinessIdentity
            currentUserRole={currentUserRole}
            roleOptions={allRoles}
            restaurants={restaurants}
            selectedRestaurant={selectedRestaurant}
            setSelectedRestaurant={setSelectedRestaurant}
            initialLoading={loading}
          />
        </div>
      )}

      {/* Zone Pricing Settings Section */}
      {activeTab === 'pricing' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <ZonePricingManagement
            restaurants={restaurants}
            selectedRestaurant={selectedRestaurant}
            setSelectedRestaurant={setSelectedRestaurant}
            initialLoading={loading}
          />
        </div>
      )}

      {/* Payment Settings Section */}
      {activeTab === 'payments' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <PaymentSettings
            restaurants={restaurants}
            selectedRestaurant={selectedRestaurant}
            setSelectedRestaurant={setSelectedRestaurant}
          />
        </div>
      )}

      {/* Currency Settings Section */}
      {activeTab === 'currency' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <CurrencyManagement
            restaurants={restaurants}
            selectedRestaurant={selectedRestaurant}
            setSelectedRestaurant={setSelectedRestaurant}
            initialLoading={loading}
          />
        </div>
      )}

      {/* Print Settings Section */}
      {activeTab === 'print' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <PrintSettings
            restaurants={restaurants}
            selectedRestaurant={selectedRestaurant}
            setSelectedRestaurant={setSelectedRestaurant}
          />
        </div>
      )}

      {/* Order Management Section */}
      {activeTab === 'order-management' && !(loading && restaurants.length === 0) && (
        <div style={{
          maxWidth: '560px',
          margin: '0 auto'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(236,72,153,0.06)',
            padding: '32px',
            border: '1px solid #f1f5f9'
          }}>
            <div style={{
              marginBottom: '28px',
              paddingBottom: '20px',
              borderBottom: '1px solid #f3e8f0'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '6px' }}>
                <div style={{
                  width: '44px',
                  height: '44px',
                  borderRadius: '14px',
                  background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  boxShadow: '0 4px 14px rgba(236,72,153,0.35)'
                }}>
                  <FaReceipt size={22} color="white" />
                </div>
                <div>
                  <h2 style={{ fontSize: '22px', fontWeight: '700', color: '#1f2937', margin: 0, letterSpacing: '-0.02em' }}>
                    Order numbering
                  </h2>
                  <p style={{ color: '#6b7280', margin: '4px 0 0 0', fontSize: '14px' }}>
                    How order #1, #2, … are assigned
                  </p>
                </div>
              </div>
            </div>

            <div style={{ marginBottom: '24px' }}>
              <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 10px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Restaurant
              </p>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                {restaurants.map((restaurant) => (
                  <button
                    key={restaurant.id}
                    onClick={() => setSelectedRestaurant(restaurant)}
                    style={{
                      background: selectedRestaurant?.id === restaurant.id ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#faf5f7',
                      color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                      padding: '10px 18px',
                      borderRadius: '12px',
                      fontWeight: '600',
                      fontSize: '14px',
                      border: selectedRestaurant?.id === restaurant.id ? 'none' : '1px solid #fef2f2',
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      boxShadow: selectedRestaurant?.id === restaurant.id ? '0 4px 12px rgba(236,72,153,0.25)' : 'none',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px'
                    }}
                  >
                    <FaStore size={14} />
                    {restaurant.name}
                  </button>
                ))}
              </div>
            </div>

            {selectedRestaurant && (
              <div style={{
                backgroundColor: '#f8fafc',
                borderRadius: '16px',
                padding: '24px',
                border: '1px solid #f1f5f9',
                marginBottom: '24px'
              }}>
                <p style={{ fontSize: '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 16px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Numbering mode
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <label style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    padding: '16px 18px',
                    backgroundColor: orderManagementSeqEnabled ? 'transparent' : 'white',
                    borderRadius: '12px',
                    border: `2px solid ${orderManagementSeqEnabled ? '#e5e7eb' : '#ef4444'}`,
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    boxShadow: orderManagementSeqEnabled ? 'none' : '0 2px 8px rgba(236,72,153,0.12)'
                  }}>
                    <input
                      type="radio"
                      name="orderMode"
                      checked={!orderManagementSeqEnabled}
                      onChange={() => setOrderManagementSeqEnabled(false)}
                      style={{ width: '18px', height: '18px', accentColor: '#ef4444' }}
                    />
                    <div>
                      <span style={{ fontSize: '15px', fontWeight: '600', color: '#1f2937' }}>Daily reset</span>
                      <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#6b7280', lineHeight: 1.4 }}>#1, #2 today → #1, #2 again tomorrow (default)</p>
                    </div>
                  </label>
                  <label style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    padding: '16px 18px',
                    backgroundColor: orderManagementSeqEnabled ? 'white' : 'transparent',
                    borderRadius: '12px',
                    border: `2px solid ${orderManagementSeqEnabled ? '#ef4444' : '#e5e7eb'}`,
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    boxShadow: orderManagementSeqEnabled ? '0 2px 8px rgba(236,72,153,0.12)' : 'none'
                  }}>
                    <input
                      type="radio"
                      name="orderMode"
                      checked={orderManagementSeqEnabled}
                      onChange={() => setOrderManagementSeqEnabled(true)}
                      style={{ width: '18px', height: '18px', accentColor: '#ef4444' }}
                    />
                    <div>
                      <span style={{ fontSize: '15px', fontWeight: '600', color: '#1f2937' }}>Sequential (never reset)</span>
                      <p style={{ margin: '4px 0 0 0', fontSize: '13px', color: '#6b7280', lineHeight: 1.4 }}>#1, #2, #3… forever</p>
                    </div>
                  </label>
                </div>
                <button
                  onClick={async () => {
                    if (!selectedRestaurant?.id) return;
                    setOrderManagementSaving(true);
                    try {
                      await apiClient.updateRestaurant(selectedRestaurant.id, {
                        orderSettings: { sequentialOrderIdEnabled: orderManagementSeqEnabled }
                      });
                      setRestaurants(prev => prev.map(r => r.id === selectedRestaurant.id ? { ...r, orderSettings: { ...(r.orderSettings || {}), sequentialOrderIdEnabled: orderManagementSeqEnabled } } : r));
                      setSelectedRestaurant(prev => prev && prev.id === selectedRestaurant.id ? { ...prev, orderSettings: { ...(prev.orderSettings || {}), sequentialOrderIdEnabled: orderManagementSeqEnabled } } : prev);
                      showSuccess('Settings saved successfully!');
                    } catch (err) {
                      console.error(err);
                      showError('Failed to save. Please try again.');
                    } finally {
                      setOrderManagementSaving(false);
                    }
                  }}
                  disabled={orderManagementSaving}
                  style={{
                    marginTop: '20px',
                    width: '100%',
                    padding: '14px 20px',
                    borderRadius: '12px',
                    fontWeight: '600',
                    fontSize: '15px',
                    border: 'none',
                    cursor: orderManagementSaving ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '10px',
                    background: orderManagementSaving ? '#9ca3af' : 'linear-gradient(135deg, #ef4444, #dc2626)',
                    color: 'white',
                    boxShadow: orderManagementSaving ? 'none' : '0 4px 14px rgba(236,72,153,0.35)'
                  }}
                >
                  {orderManagementSaving ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={16} /> : <FaSave size={16} />}
                  {orderManagementSaving ? 'Saving…' : 'Save'}
                </button>
              </div>
            )}

            {!selectedRestaurant && restaurants.length > 0 && (
              <p style={{ color: '#9ca3af', fontSize: '14px', textAlign: 'center', padding: '20px 0' }}>Choose a restaurant above to set order numbering.</p>
            )}
            {!selectedRestaurant && restaurants.length === 0 && (
              <p style={{ color: '#9ca3af', fontSize: '14px', textAlign: 'center', padding: '20px 0' }}>Add a restaurant first, then configure order numbering here.</p>
            )}
          </div>

          {/* Tax invoice number (financial-year bill number; orderSettings.taxInvoiceNumbering, off by default) */}
          {selectedRestaurant && (
            <TaxInvoiceNumberCard
              restaurant={selectedRestaurant}
              onSaved={(value) => {
                const apply = (r) => ({ ...r, orderSettings: { ...(r.orderSettings || {}), taxInvoiceNumbering: value } });
                setRestaurants(prev => prev.map(r => (r.id === selectedRestaurant.id ? apply(r) : r)));
                setSelectedRestaurant(prev => (prev && prev.id === selectedRestaurant.id ? apply(prev) : prev));
              }}
            />
          )}

          {/* Edit Completed Orders Card */}
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            boxShadow: '0 8px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(239,68,68,0.06)',
            padding: '32px',
            border: '1px solid #f1f5f9',
            marginTop: '24px'
          }}>
            <div style={{ marginBottom: '28px', paddingBottom: '20px', borderBottom: '1px solid #f3e8f0' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '6px' }}>
                <div style={{
                  width: '44px', height: '44px', borderRadius: '14px',
                  background: 'linear-gradient(135deg, #f59e0b, #d97706)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  boxShadow: '0 4px 14px rgba(245,158,11,0.35)'
                }}>
                  <FaEdit size={20} color="white" />
                </div>
                <div>
                  <h2 style={{ fontSize: '22px', fontWeight: '700', color: '#1f2937', margin: 0 }}>
                    Edit Completed Orders
                  </h2>
                  <p style={{ color: '#6b7280', margin: '4px 0 0 0', fontSize: '14px' }}>
                    Allow specific users to edit completed order metadata
                  </p>
                </div>
              </div>
            </div>

            <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '16px', lineHeight: 1.6 }}>
              Search for a user by phone number or email to grant them permission to edit completed orders.
              They can change order type, payment method, customer info, and delivery type — but NOT items or prices.
            </p>

            {/* Search user */}
            <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
              <input
                type="text"
                value={editCompletedSearch}
                onChange={(e) => setEditCompletedSearch(e.target.value)}
                placeholder="Enter phone number or email..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && editCompletedSearch.trim().length >= 3) {
                    setEditCompletedSearching(true);
                    apiClient.searchAdminUsers(editCompletedSearch.trim()).then(res => {
                      setEditCompletedSearchResults(res.users || []);
                    }).catch(() => {
                      showError('Failed to search users');
                    }).finally(() => setEditCompletedSearching(false));
                  }
                }}
                style={{
                  flex: 1, padding: '12px 16px', borderRadius: '12px',
                  border: '1px solid #e5e7eb', fontSize: '14px', outline: 'none'
                }}
              />
              <button
                onClick={() => {
                  if (editCompletedSearch.trim().length < 3) return;
                  setEditCompletedSearching(true);
                  apiClient.searchAdminUsers(editCompletedSearch.trim()).then(res => {
                    setEditCompletedSearchResults(res.users || []);
                  }).catch(() => {
                    showError('Failed to search users');
                  }).finally(() => setEditCompletedSearching(false));
                }}
                disabled={editCompletedSearching || editCompletedSearch.trim().length < 3}
                style={{
                  padding: '12px 20px', borderRadius: '12px', fontWeight: '600', fontSize: '14px',
                  border: 'none', cursor: editCompletedSearching ? 'not-allowed' : 'pointer',
                  background: editCompletedSearching ? '#9ca3af' : 'linear-gradient(135deg, #f59e0b, #d97706)',
                  color: 'white', display: 'flex', alignItems: 'center', gap: '8px'
                }}
              >
                {editCompletedSearching ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={14} /> : <FaSearch size={14} />}
                Search
              </button>
            </div>

            {/* Search results */}
            {editCompletedSearchResults.length > 0 && (
              <div style={{
                backgroundColor: '#f8fafc', borderRadius: '12px', padding: '16px',
                border: '1px solid #e5e7eb', marginBottom: '20px'
              }}>
                <p style={{ fontSize: '12px', fontWeight: '600', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase' }}>
                  Search Results
                </p>
                {editCompletedSearchResults.map(u => (
                  <div key={u.id} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '12px 14px', backgroundColor: 'white', borderRadius: '10px',
                    border: '1px solid #e5e7eb', marginBottom: '8px'
                  }}>
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937' }}>{u.name || 'No name'}</div>
                      <div style={{ fontSize: '12px', color: '#6b7280' }}>{u.email} {u.phone && `• ${u.phone}`} • {u.role}</div>
                    </div>
                    <button
                      onClick={async () => {
                        setEditCompletedTogglingId(u.id);
                        try {
                          const newAllow = !u.allowEditCompletedOrders;
                          await apiClient.toggleEditCompletedPermission(u.id, newAllow);
                          setEditCompletedSearchResults(prev => prev.map(x => x.id === u.id ? { ...x, allowEditCompletedOrders: newAllow } : x));
                          // Refresh permitted users list
                          const res = await apiClient.getUsersWithEditPermission();
                          setEditCompletedPermittedUsers(res.users || []);
                          showSuccess(newAllow ? 'Permission enabled' : 'Permission removed');
                        } catch {
                          showError('Failed to update permission');
                        } finally {
                          setEditCompletedTogglingId(null);
                        }
                      }}
                      disabled={editCompletedTogglingId === u.id}
                      style={{
                        padding: '8px 16px', borderRadius: '8px', fontWeight: '600', fontSize: '13px',
                        border: 'none', cursor: editCompletedTogglingId === u.id ? 'not-allowed' : 'pointer',
                        background: u.allowEditCompletedOrders ? '#fee2e2' : '#dcfce7',
                        color: u.allowEditCompletedOrders ? '#dc2626' : '#16a34a'
                      }}
                    >
                      {editCompletedTogglingId === u.id ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={12} /> : u.allowEditCompletedOrders ? 'Revoke' : 'Grant'}
                    </button>
                  </div>
                ))}
              </div>
            )}

            {editCompletedSearchResults.length === 0 && editCompletedSearch.trim().length >= 3 && !editCompletedSearching && (
              <p style={{ fontSize: '13px', color: '#9ca3af', marginBottom: '16px' }}>No users found. Try a different phone number or email.</p>
            )}

            {/* Currently permitted users */}
            {editCompletedPermittedUsers.length > 0 && (
              <div>
                <p style={{ fontSize: '12px', fontWeight: '600', color: '#6b7280', marginBottom: '12px', textTransform: 'uppercase' }}>
                  Users with Edit Permission ({editCompletedPermittedUsers.length})
                </p>
                {editCompletedPermittedUsers.map(u => (
                  <div key={u.id} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 14px', backgroundColor: '#fffbeb', borderRadius: '10px',
                    border: '1px solid #fde68a', marginBottom: '8px'
                  }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: '600', color: '#1f2937' }}>{u.name || 'No name'}</div>
                      <div style={{ fontSize: '11px', color: '#6b7280' }}>{u.email} {u.phone && `• ${u.phone}`} • {u.role}</div>
                    </div>
                    <button
                      onClick={async () => {
                        setEditCompletedTogglingId(u.id);
                        try {
                          await apiClient.toggleEditCompletedPermission(u.id, false);
                          setEditCompletedPermittedUsers(prev => prev.filter(x => x.id !== u.id));
                          showSuccess('Permission removed');
                        } catch {
                          showError('Failed to remove permission');
                        } finally {
                          setEditCompletedTogglingId(null);
                        }
                      }}
                      disabled={editCompletedTogglingId === u.id}
                      style={{
                        padding: '6px 14px', borderRadius: '8px', fontWeight: '600', fontSize: '12px',
                        border: 'none', cursor: editCompletedTogglingId === u.id ? 'not-allowed' : 'pointer',
                        background: '#fee2e2', color: '#dc2626'
                      }}
                    >
                      {editCompletedTogglingId === u.id ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={11} /> : 'Revoke'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* WhatsApp Cancel/Delete Notification Card */}
          {selectedRestaurant && (
            <div style={{
              backgroundColor: 'white',
              borderRadius: '16px',
              boxShadow: '0 8px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(34,197,94,0.06)',
              padding: '32px',
              border: '1px solid #f1f5f9',
              marginTop: '24px'
            }}>
              <div style={{ marginBottom: '20px', paddingBottom: '16px', borderBottom: '1px solid #f3e8f0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '6px' }}>
                  <div style={{
                    width: '44px', height: '44px', borderRadius: '14px',
                    background: 'linear-gradient(135deg, #22c55e, #16a34a)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    boxShadow: '0 4px 14px rgba(34,197,94,0.35)'
                  }}>
                    <FaBell size={20} color="white" />
                  </div>
                  <div>
                    <h2 style={{ fontSize: '22px', fontWeight: '700', color: '#1f2937', margin: 0 }}>
                      Cancel/Delete Alerts
                    </h2>
                    <p style={{ color: '#6b7280', margin: '4px 0 0 0', fontSize: '14px' }}>
                      WhatsApp notification when orders are cancelled or deleted
                    </p>
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
                <button
                  type="button"
                  onClick={() => setNotifyOwnerOnCancelWA(prev => !prev)}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {notifyOwnerOnCancelWA
                    ? <FaToggleOn size={28} color="#22c55e" />
                    : <FaToggleOff size={28} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937' }}>
                    Send WhatsApp alert to owner
                  </span>
                  <div style={{ fontSize: '12px', color: '#6b7280' }}>
                    Notify via WhatsApp when any staff cancels or deletes an order
                  </div>
                </div>
              </div>
              <p style={{ fontSize: '12px', color: '#9ca3af', marginBottom: '16px' }}>
                Requires WhatsApp to be connected in Automation settings. Alert is sent to the restaurant owner phone number.
              </p>
              <button
                onClick={async () => {
                  if (!selectedRestaurant?.id) return;
                  setNotifyOwnerOnCancelWASaving(true);
                  try {
                    await apiClient.updateRestaurant(selectedRestaurant.id, {
                      orderSettings: { notifyOwnerOnCancelWhatsApp: notifyOwnerOnCancelWA }
                    });
                    setRestaurants(prev => prev.map(r => r.id === selectedRestaurant.id
                      ? { ...r, orderSettings: { ...(r.orderSettings || {}), notifyOwnerOnCancelWhatsApp: notifyOwnerOnCancelWA } }
                      : r
                    ));
                    setSelectedRestaurant(prev => prev && prev.id === selectedRestaurant.id
                      ? { ...prev, orderSettings: { ...(prev.orderSettings || {}), notifyOwnerOnCancelWhatsApp: notifyOwnerOnCancelWA } }
                      : prev
                    );
                    showSuccess('Settings saved successfully!');
                  } catch (err) {
                    console.error(err);
                    showError('Failed to save. Please try again.');
                  } finally {
                    setNotifyOwnerOnCancelWASaving(false);
                  }
                }}
                disabled={notifyOwnerOnCancelWASaving}
                style={{
                  width: '100%',
                  padding: '14px 20px',
                  borderRadius: '12px',
                  fontWeight: '600',
                  fontSize: '15px',
                  border: 'none',
                  cursor: notifyOwnerOnCancelWASaving ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '10px',
                  background: notifyOwnerOnCancelWASaving ? '#9ca3af' : 'linear-gradient(135deg, #22c55e, #16a34a)',
                  color: 'white',
                  boxShadow: notifyOwnerOnCancelWASaving ? 'none' : '0 4px 14px rgba(34,197,94,0.35)'
                }}
              >
                {notifyOwnerOnCancelWASaving ? <FaSpinner style={{ animation: 'spin 1s linear infinite' }} size={16} /> : <FaSave size={16} />}
                {notifyOwnerOnCancelWASaving ? 'Saving…' : 'Save'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Offers & Discounts Section */}
      {activeTab === 'offers' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: isMobile ? '12px' : '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          border: '1px solid #f1f5f9',
          overflow: 'hidden',
          padding: isMobile ? '12px' : '24px'
        }}>
          {/* Restaurant Selector */}
          {restaurants.length > 1 && (
            <div style={{ marginBottom: isMobile ? '12px' : '20px' }}>
              <p style={{ fontSize: isMobile ? '11px' : '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 8px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Restaurant
              </p>
              <div style={{ display: 'flex', gap: isMobile ? '6px' : '10px', flexWrap: 'wrap' }}>
                {restaurants.map((restaurant) => {
                  const isActive = (offersSelectedRestaurant?.id || selectedRestaurant?.id) === restaurant.id;
                  return (
                    <button
                      key={restaurant.id}
                      onClick={() => setOffersSelectedRestaurant(restaurant)}
                      style={{
                        background: isActive ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#faf5f7',
                        color: isActive ? 'white' : '#374151',
                        padding: isMobile ? '7px 12px' : '10px 18px',
                        borderRadius: '12px',
                        fontWeight: '600',
                        fontSize: isMobile ? '12px' : '14px',
                        border: isActive ? 'none' : '1px solid #fef2f2',
                        cursor: 'pointer',
                        transition: 'all 0.2s',
                        boxShadow: isActive ? '0 4px 12px rgba(236,72,153,0.25)' : 'none',
                        display: 'flex',
                        alignItems: 'center',
                        gap: isMobile ? '6px' : '8px'
                      }}
                    >
                      <FaStore size={isMobile ? 11 : 14} />
                      {restaurant.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <OffersManagement
            key={offersSelectedRestaurant?.id || selectedRestaurant?.id}
            embedded={true}
            restaurantId={offersSelectedRestaurant?.id || selectedRestaurant?.id}
            restaurants={restaurants}
          />
        </div>
      )}

      {/* Loyalty Program Section */}
      {activeTab === 'loyalty' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: isMobile ? '12px' : '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          border: '1px solid #f1f5f9',
          overflow: 'hidden',
          padding: isMobile ? '12px' : '24px'
        }}>
          {/* Restaurant Selector */}
          <div style={{ marginBottom: isMobile ? '12px' : '20px' }}>
            <p style={{ fontSize: isMobile ? '11px' : '13px', fontWeight: '600', color: '#6b7280', margin: '0 0 8px 0', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              Restaurant
            </p>
            <div style={{ display: 'flex', gap: isMobile ? '6px' : '10px', flexWrap: 'wrap' }}>
              {restaurants.map((restaurant) => (
                <button
                  key={restaurant.id}
                  onClick={() => setSelectedRestaurant(restaurant)}
                  style={{
                    background: selectedRestaurant?.id === restaurant.id ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#faf5f7',
                    color: selectedRestaurant?.id === restaurant.id ? 'white' : '#374151',
                    padding: isMobile ? '7px 12px' : '10px 18px',
                    borderRadius: '12px',
                    fontWeight: '600',
                    fontSize: isMobile ? '12px' : '14px',
                    border: selectedRestaurant?.id === restaurant.id ? 'none' : '1px solid #fef2f2',
                    cursor: 'pointer',
                    transition: 'all 0.2s',
                    boxShadow: selectedRestaurant?.id === restaurant.id ? '0 4px 12px rgba(236,72,153,0.25)' : 'none',
                    display: 'flex',
                    alignItems: 'center',
                    gap: isMobile ? '6px' : '8px'
                  }}
                >
                  <FaStore size={isMobile ? 11 : 14} />
                  {restaurant.name}
                </button>
              ))}
            </div>
          </div>

          {selectedRestaurant ? (
            <CustomerAppSettings key={selectedRestaurant.id} embedded={true} restaurantId={selectedRestaurant.id} section="loyalty" />
          ) : (
            <div style={{ textAlign: 'center', padding: '40px 20px', color: '#6b7280' }}>
              <FaStar size={48} style={{ marginBottom: '16px', opacity: 0.5 }} />
              <p style={{ fontSize: '16px', margin: 0 }}>Please select a restaurant to manage loyalty settings</p>
            </div>
          )}
        </div>
      )}

      {/* Event Calendar settings tab */}
      {activeTab === 'calendar' && ['owner', 'admin', 'co-owner', 'manager'].includes(String(currentUserRole || '').toLowerCase()) && (
        <CalendarSettingsPanel restaurantId={selectedRestaurant?.id || null} isMobile={isClient && isMobile} />
      )}

      {/* Feedback Settings Tab */}
      {activeTab === 'feedback-settings' && (
        <div style={{ padding: isClient && isMobile ? '12px' : '24px' }}>
          <h2 style={{ fontSize: '20px', fontWeight: 700, color: '#1e293b', margin: '0 0 20px 0' }}>Feedback Form Settings</h2>
          {loadingFeedbackSettings ? (
            <div style={{ textAlign: 'center', padding: '40px', color: '#6b7280' }}><FaSpinner className="animate-spin" style={{ fontSize: '24px', margin: '0 auto 8px' }} /> Loading...</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '600px' }}>
              <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(0,0,0,0.06)', border: '1px solid #f3f4f6' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}><FaWhatsapp color="#25d366" /> Auto-send via WhatsApp</div>
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>Send feedback form link to customers after order completion</div>
                  </div>
                  <button onClick={() => setFeedbackSettings(p => ({ ...p, whatsappAutoSend: !p.whatsappAutoSend }))} style={{ width: '44px', height: '24px', borderRadius: '12px', border: 'none', cursor: 'pointer', backgroundColor: feedbackSettings.whatsappAutoSend ? '#ef4444' : '#d1d5db', position: 'relative', transition: 'background-color 0.2s' }}>
                    <div style={{ width: '20px', height: '20px', borderRadius: '10px', backgroundColor: 'white', position: 'absolute', top: '2px', left: feedbackSettings.whatsappAutoSend ? '22px' : '2px', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                  <div>
                    <div style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '8px' }}><FaQrcode color="#6b7280" /> QR Code on Bill</div>
                    <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>Add feedback form QR code to printed bills</div>
                  </div>
                  <button onClick={() => setFeedbackSettings(p => ({ ...p, qrOnBill: !p.qrOnBill }))} style={{ width: '44px', height: '24px', borderRadius: '12px', border: 'none', cursor: 'pointer', backgroundColor: feedbackSettings.qrOnBill ? '#ef4444' : '#d1d5db', position: 'relative', transition: 'background-color 0.2s' }}>
                    <div style={{ width: '20px', height: '20px', borderRadius: '10px', backgroundColor: 'white', position: 'absolute', top: '2px', left: feedbackSettings.qrOnBill ? '22px' : '2px', transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.2)' }} />
                  </button>
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#1e293b', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '8px' }}><FaLink color="#6b7280" /> Default Feedback Form</div>
                  <select value={feedbackSettings.defaultFormId} onChange={e => setFeedbackSettings(p => ({ ...p, defaultFormId: e.target.value }))} style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #d1d5db', fontSize: '14px', color: '#374151' }}>
                    <option value="">No form selected</option>
                    {feedbackForms.map(f => <option key={f.id} value={f.id}>{f.title}</option>)}
                  </select>
                  {feedbackForms.length === 0 && (
                    <p style={{ fontSize: '12px', color: '#9ca3af', marginTop: '6px' }}>No active feedback forms. Create one from the <Link href="/feedback" style={{ color: '#ef4444', textDecoration: 'underline' }}>Feedback page</Link>.</p>
                  )}
                </div>
              </div>
              <button onClick={handleSaveFeedbackSettings} disabled={savingFeedbackSettings} style={{ alignSelf: 'flex-start', padding: '10px 24px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white', fontSize: '14px', fontWeight: 600, cursor: 'pointer', opacity: savingFeedbackSettings ? 0.6 : 1 }}>
                {savingFeedbackSettings ? 'Saving...' : 'Save Settings'}
              </button>
              {feedbackSaveMsg && (
                <span style={{ fontSize: '13px', fontWeight: 600, color: feedbackSaveMsg.type === 'success' ? '#059669' : '#dc2626' }}>{feedbackSaveMsg.text}</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Google Reviews Section */}
      {activeTab === 'google-reviews' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '12px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
          padding: '24px',
          border: '1px solid #e5e7eb',
          minHeight: '400px'
        }}>
          {!selectedRestaurant ? (
            <div style={{
              textAlign: 'center',
              padding: '60px 20px',
              color: '#6b7280'
            }}>
              <FaGoogle size={48} style={{ marginBottom: '16px', color: '#d1d5db' }} />
              <h3 style={{ fontSize: '20px', fontWeight: '600', marginBottom: '8px', color: '#374151' }}>
                Select a Restaurant
              </h3>
              <p>Please select a restaurant from the dropdown above to manage Google Reviews.</p>
            </div>
          ) : (
            <GoogleReviews
              restaurantId={selectedRestaurant.id}
              restaurant={selectedRestaurant}
            />
          )}
        </div>
      )}

      {activeTab === 'whatsapp' && !(loading && restaurants.length === 0) && (
        <WhatsAppTab
          selectedRestaurant={selectedRestaurant}
        />
      )}

      {activeTab === 'whatsapp-ordering' && !(loading && restaurants.length === 0) && (
        <WhatsAppOrderingTab
          restaurantId={selectedRestaurant?.id}
          restaurantName={selectedRestaurant?.name || 'Your Restaurant'}
          currencySymbol={selectedRestaurant?.currencySettings?.currencySymbol || selectedRestaurant?.currencySymbol || '₹'}
          onGoToConnect={() => setActiveTab('whatsapp')}
        />
      )}

      {activeTab === 'ecr-terminal' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <EcrTerminalSettings
            restaurantId={selectedRestaurant?.id}
            selectedRestaurant={selectedRestaurant}
          />
        </div>
      )}

      {/* ==================== DYNAMICS 365 BUSINESS CENTRAL TAB ==================== */}
      {activeTab === 'd365' && !(loading && restaurants.length === 0) && (
        <div style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
          padding: '24px',
          border: '1px solid #f1f5f9'
        }}>
          <D365Settings
            restaurantId={selectedRestaurant?.id}
            selectedRestaurant={selectedRestaurant}
          />
        </div>
      )}

      {/* ==================== WAITER APP SETTINGS TAB ==================== */}
      {activeTab === 'roles' && (selectedRestaurant?.rolesV2 === true || selectedRestaurant?.rolesV2Allowed === true) && (currentUserRole === 'owner' || currentUserRole === 'admin') && (
        <RolesSettings restaurant={selectedRestaurant} currentUserRole={currentUserRole} />
      )}

      {activeTab === 'staff-access' && !(loading && restaurants.length === 0) && (
        <StaffAccessSettings
          restaurant={selectedRestaurant}
          posSettings={posSettings}
          setPosSettings={setPosSettings}
          roles={allRoles}
          onSave={handleSaveDashboardSettings}
          saving={posSettingsSaving}
        />
      )}

      {activeTab === 'waiter-app' && !(loading && restaurants.length === 0) && (
        <div>
          {/* Header */}
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '24px',
            flexWrap: 'wrap',
            gap: '12px'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
              <div style={{
                width: '42px',
                height: '42px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <FaMobileAlt size={18} color="white" />
              </div>
              <div>
                <h2 style={{ fontSize: '16px', fontWeight: 700, color: '#111827', margin: 0 }}>Waiter App Settings</h2>
                <p style={{ color: '#6b7280', margin: '2px 0 0 0', fontSize: '13px' }}>
                  Control what waiters see in the mobile app
                </p>
              </div>
            </div>
            <button
              onClick={handleSaveDashboardSettings}
              disabled={posSettingsSaving || !selectedRestaurant}
              style={{
                padding: '10px 24px',
                background: (posSettingsSaving || !selectedRestaurant) ? '#e5e7eb' : 'linear-gradient(135deg, #6366f1, #4f46e5)',
                color: (posSettingsSaving || !selectedRestaurant) ? '#9ca3af' : 'white',
                border: 'none',
                borderRadius: '10px',
                fontWeight: '600',
                fontSize: '13px',
                cursor: (posSettingsSaving || !selectedRestaurant) ? 'not-allowed' : 'pointer',
              }}
            >
              {posSettingsSaving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>

          {/* Restaurant selector info */}
          {selectedRestaurant && (
            <div style={{
              padding: '10px 14px',
              background: '#f0f0ff',
              borderRadius: '8px',
              marginBottom: '20px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              fontSize: '12px',
              color: '#4f46e5'
            }}>
              <FaStore size={12} />
              <span>Settings for: <strong>{selectedRestaurant.name}</strong></span>
            </div>
          )}

          {/* Which roles these settings apply to (waiters always) */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '4px' }}>Apply these settings to</span>
            <span style={{ fontSize: '11px', color: '#9ca3af', display: 'block', marginBottom: '12px' }}>
              Waiters always follow them. Tick other roles to apply the same tabs, More-menu items and table buttons to them in the app (the Home Screen buttons are on the waiter home only). Owner, admin and manager are never limited here.
            </span>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ padding: '6px 12px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, background: '#4f46e5', color: '#fff', opacity: 0.8 }}>Waiter ✓</span>
              {[...new Set(['captain', 'supervisor', 'employee', 'cashier', ...allRoles.map(r => String(r).toLowerCase())])]
                .filter(r => r && !['owner', 'admin', 'co-owner', 'manager', 'waiter', 'super-admin', 'super_admin', 'customer'].includes(r))
                .map(r => {
                  const list = Array.isArray(posSettings.waiterAppConfig?.applyToRoles) ? posSettings.waiterAppConfig.applyToRoles.map(x => String(x).toLowerCase()) : [];
                  const on = list.includes(r);
                  return (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setPosSettings(prev => {
                        const cur = Array.isArray(prev.waiterAppConfig?.applyToRoles) ? prev.waiterAppConfig.applyToRoles.map(x => String(x).toLowerCase()) : [];
                        const next = on ? cur.filter(x => x !== r) : [...cur, r];
                        return { ...prev, waiterAppConfig: { ...(prev.waiterAppConfig || {}), applyToRoles: next } };
                      })}
                      style={{
                        padding: '6px 12px', borderRadius: '999px', fontSize: '12px', fontWeight: 600, cursor: 'pointer',
                        border: on ? '1px solid #4f46e5' : '1px solid #e5e7eb',
                        background: on ? '#eef2ff' : '#fff', color: on ? '#4338ca' : '#6b7280', textTransform: 'capitalize',
                      }}
                    >
                      {on ? '✓ ' : ''}{r}
                    </button>
                  );
                })}
            </div>
          </div>

          {/* Home Screen Quick Actions */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '12px' }}>Home Screen</span>
            {[
              { key: 'showStartOrder', label: 'Start Order Button', desc: 'Main "Start Order" action on waiter home' },
              { key: 'showTables', label: 'Tables Button', desc: 'Quick action to view tables' },
              { key: 'showKitchen', label: 'Kitchen Button', desc: 'Quick action to view kitchen orders' },
              { key: 'showOrders', label: 'Orders Button', desc: 'Quick action to view orders' },
            ].map(item => (
              <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({
                    ...prev,
                    waiterAppConfig: {
                      ...(prev.waiterAppConfig || {}),
                      [item.key]: !(prev.waiterAppConfig?.[item.key] !== false)
                    }
                  }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.waiterAppConfig?.[item.key] !== false
                    ? <FaToggleOn size={26} color="#6366f1" />
                    : <FaToggleOff size={26} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{item.label}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{item.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Bottom Navigation Tabs */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '12px' }}>Bottom Navigation Tabs</span>
            {[
              { key: 'showTablesTab', label: 'Tables Tab', desc: 'Tables tab in bottom navigation' },
              { key: 'showMenuTab', label: 'Menu Tab', desc: 'Menu tab in bottom navigation' },
              { key: 'showOrdersTab', label: 'Orders Tab', desc: 'Orders tab in bottom navigation' },
            ].map(item => (
              <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({
                    ...prev,
                    waiterAppConfig: {
                      ...(prev.waiterAppConfig || {}),
                      [item.key]: !(prev.waiterAppConfig?.[item.key] !== false)
                    }
                  }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.waiterAppConfig?.[item.key] !== false
                    ? <FaToggleOn size={26} color="#6366f1" />
                    : <FaToggleOff size={26} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{item.label}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{item.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Tables Screen Buttons */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '12px' }}>Tables Screen</span>
            {[
              { key: 'showResetTablesButton', label: 'Reset Tables Button', desc: 'Red reset button on tables screen (default: hidden)' },
              { key: 'showRefreshButton', label: 'Refresh Button', desc: 'Sync/refresh button on tables screen (default: hidden)' },
            ].map(item => (
              <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({
                    ...prev,
                    waiterAppConfig: {
                      ...(prev.waiterAppConfig || {}),
                      [item.key]: !prev.waiterAppConfig?.[item.key]
                    }
                  }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.waiterAppConfig?.[item.key]
                    ? <FaToggleOn size={26} color="#6366f1" />
                    : <FaToggleOff size={26} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{item.label}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{item.desc}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Menu permissions for waiters (enforced by the backend) */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '4px' }}>Menu Permissions</span>
            <div style={{ fontSize: '11.5px', color: '#6b7280', marginBottom: '12px', lineHeight: 1.5 }}>
              What waiters, captains and kitchen staff can change on the menu (app and web). They can always view it and take orders.
              Cashiers, managers and owners are not affected. A staff member&apos;s own permissions in <b>Staff</b> override these.
            </div>
            {[
              { key: 'menuCanMarkOutOfStock', label: 'Mark out of stock / hide', desc: 'Hide an item or mark it out of stock', defaultOn: true },
              { key: 'menuCanEdit', label: 'Edit items', desc: 'Change price, name, details of an item', defaultOn: false },
              { key: 'menuCanAdd', label: 'Add items', desc: 'Create new menu items', defaultOn: false },
              { key: 'menuCanDelete', label: 'Delete items', desc: 'Remove items from the menu', defaultOn: false },
            ].map(item => {
              const on = item.defaultOn ? posSettings.waiterAppConfig?.[item.key] !== false : posSettings.waiterAppConfig?.[item.key] === true;
              return (
                <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setPosSettings(prev => ({
                      ...prev,
                      waiterAppConfig: { ...(prev.waiterAppConfig || {}), [item.key]: !on }
                    }))}
                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                    aria-label={item.label}
                  >
                    {on ? <FaToggleOn size={26} color="#6366f1" /> : <FaToggleOff size={26} color="#d1d5db" />}
                  </button>
                  <div>
                    <span style={{ fontSize: '13px', color: '#374151' }}>{item.label}</span>
                    <div style={{ fontSize: '11px', color: '#9ca3af' }}>{item.desc}</div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* More Tab Items */}
          <div style={{ background: '#fff', border: '1px solid #f3f4f6', borderRadius: '12px', padding: '20px', marginBottom: '16px' }}>
            <span style={{ fontSize: '13px', fontWeight: 600, color: '#374151', display: 'block', marginBottom: '12px' }}>More Tab Items</span>
            {[
              { key: 'showKitchenDisplay', label: 'Kitchen Display', desc: 'Kitchen display screen in More menu' },
              { key: 'showAttendance', label: 'Attendance', desc: 'Attendance tracking in More menu' },
              { key: 'showBilling', label: 'Billing', desc: 'Billing screen in More menu' },
              { key: 'showPrinterSettings', label: 'Printer Settings', desc: 'Printer settings in More menu' },
              { key: 'showOrderHistory', label: 'Order History', desc: 'Order history in More menu' },
            ].map(item => (
              <div key={item.key} style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '10px' }}>
                <button
                  type="button"
                  onClick={() => setPosSettings(prev => ({
                    ...prev,
                    waiterAppConfig: {
                      ...(prev.waiterAppConfig || {}),
                      [item.key]: !(prev.waiterAppConfig?.[item.key] !== false)
                    }
                  }))}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, lineHeight: 1 }}
                >
                  {posSettings.waiterAppConfig?.[item.key] !== false
                    ? <FaToggleOn size={26} color="#6366f1" />
                    : <FaToggleOff size={26} color="#d1d5db" />}
                </button>
                <div>
                  <span style={{ fontSize: '13px', color: '#374151' }}>{item.label}</span>
                  <div style={{ fontSize: '11px', color: '#9ca3af' }}>{item.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'offline-data' && (
        <OfflineDataTab />
      )}

      {activeTab === 'terminals' && (
        <TerminalsTab restaurantId={selectedRestaurant?.id} />
      )}

      {activeTab === 'app-download' && (
        <AppDownloadTab />

      )}

      <style jsx>{`
        @keyframes bounce {
          0%, 20%, 50%, 80%, 100% {
            transform: translateY(0);
          }
          40% {
            transform: translateY(-10px);
          }
          60% {
            transform: translateY(-5px);
          }
        }
        
        @keyframes spin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        
        @keyframes slideUp {
          from { 
            transform: translateY(100%);
          }
          to { 
            transform: translateY(0);
          }
        }
        
        @media (max-width: 768px) {
          .mobile-modal {
            transform: translateY(0) !important;
          }
        }
      `}</style>
    </div>
  );
};

export default Admin;