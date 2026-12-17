'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { orderDisplayNumber, billNumberLabel } from '../../../utils/orderNumber';
import { useRouter } from 'next/navigation';
import { useLoading } from '../../../contexts/LoadingContext';
import { useCurrency } from '../../../contexts/CurrencyContext';
import apiClient from '../../../lib/api';
import { useNotification } from '../../../components/Notification.js';
import { t, getCurrentLanguage } from '../../../lib/i18n';
import { canPerform } from '../../../lib/permissions';
import { getEffectivePageAccess } from '../../../lib/pageAccessConfig';
import { getCachedTablesData, setCachedTablesData } from '../../../utils/dashboardCache';
import { getCachedData, setCachedData } from '../../../lib/offlineDb';
import OfflineBanner from '../../../components/OfflineBanner';
import TableFloorPlan from '../../../components/TableFloorPlan';
import TableCard from '../../../components/TableCard';
import { tableLabel } from '../../../utils/tableLabel';
import { useTableCardSize, tableGridColumns, tableGridGap, TableCardSizeToggle, useHideFloatingButtons, useTablesFocus } from '../../../hooks/useTableCardSize';
import ChairCluster from '../../../components/ChairCluster';
import TableActionsSheet from '../../../components/TableActionsSheet';
import TableChecksSheet from '../../../components/TableChecksSheet';
import { useNetworkStatus } from '../../../hooks/useNetworkStatus';
import {
  FaPlus, FaTrash, FaCog, FaUsers, FaClock, FaUtensils, FaCheck, FaBan, FaChair,
  FaHome, FaEdit, FaEllipsisV, FaCalendarAlt, FaTools, FaTimes, FaPhoneAlt,
  FaUser, FaChevronDown, FaEye, FaChevronLeft, FaChevronRight, FaSearch,
  FaLayerGroup, FaConciergeBell, FaArrowRight, FaSpinner, FaArrowUp, FaArrowDown, FaSortAmountDown, FaQrcode,
  FaPrint, FaReceipt, FaExchangeAlt, FaTruck, FaTh, FaThLarge, FaColumns, FaGripVertical,
  FaBars, FaExpand, FaCompress
} from 'react-icons/fa';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import QRCode from 'qrcode';
import { getBillPrintCSS, getBillHeaderHTML } from '../../../utils/printFontSizes';
import { printDocument, supportsNativeAutoPrint } from '../../../utils/printBridge';
import { generateBillHTML } from '../../../utils/printHtmlGenerator';
import { toPrintDate, buildCustomFooterHtml, buildInclusiveTaxNote } from '../../../utils/printTemplates/helpers';
import { useEtimsBillPrint } from '../../../hooks/useEtimsBillPrint';
import { printKOTByStations } from '../../../utils/printKotStations';
// Dynamic imports — loaded on first use
const TableBillingModal = dynamic(() => import('../../../components/TableBillingModal'), { ssr: false });
const MoveOrderModal = dynamic(() => import('../../../components/MoveOrderModal'), { ssr: false });
import { ref, onChildAdded, off, query, orderByChild, startAt } from 'firebase/database';
import { database } from '../../../../firebase';
import { subscribeRestaurantEvents } from '../../../lib/realtimeSubscribe';
import { isLocalServerMode } from '../../../lib/localServer';
import useTimedMenu from '../../../hooks/useTimedMenu';
import { fmtTime, fmtDate } from '../../../lib/restaurantTime';

const QrMenusPanel = dynamic(() => import('../../../components/QrMenusPanel'), { ssr: false });
const DeliveryTakeawayPanel = dynamic(
  () => import('../../../components/DeliveryTakeawayPanel'),
  { ssr: false }
);

const TableQRCodesModal = ({ isOpen, onClose, floors, restaurant, onTablesChanged }) => {
  const [qrCodes, setQrCodes] = useState(new Map());
  const [customTableId, setCustomTableId] = useState(''); // selected existing table (dropdown)
  const [customSeat, setCustomSeat] = useState('');       // '' = whole table, else a seat label
  const [customQR, setCustomQR] = useState(null);
  const [copiedTable, setCopiedTable] = useState(null);
  const [savingTableId, setSavingTableId] = useState(null);   // table whose seat-count is being saved
  const [deleteConfirmId, setDeleteConfirmId] = useState(null); // table pending delete confirm
  const [tableActionErr, setTableActionErr] = useState('');
  const [qrMode, setQrMode] = useState('table'); // 'table' = one QR per table · 'seat' = one QR per chair
  const [seatQrCodes, setSeatQrCodes] = useState(new Map()); // key: `${tableName}::${seat}` → dataUrl
  const [seatGenLoading, setSeatGenLoading] = useState(false);
  const [takeawayQr, setTakeawayQr] = useState(null);   // single restaurant-level takeaway QR
  const [selectedTableIds, setSelectedTableIds] = useState(() => new Set()); // Per-Table bulk delete
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const seatCountOf = (table) => Math.max(1, parseInt(table.capacity, 10) || parseInt(table.seats, 10) || 4);
  // Per-seat QR: label chairs A, B, C… (nicer than 1,2,3) and cap at 26 (A–Z). The label is a plain
  // string that flows straight through: QR ?seat=A → order.chairNumber → bill / KOT / history.
  const SEAT_QR_MAX = 26;
  const seatQrCountOf = (table) => Math.min(seatCountOf(table), SEAT_QR_MAX);
  const seatLabel = (s) => String.fromCharCode(64 + s); // 1→A, 2→B … 26→Z
  const disabledSeatsOf = (table) => new Set((Array.isArray(table.disabledSeats) ? table.disabledSeats : []).map(String)); // chairs the owner removed

  const getQRUrl = (tableName, seat = null) => {
    const isDev = process.env.NODE_ENV === 'development';
    // Optional per-seat/chair sub-QR: adds &seat=M so the ordering page can record the seat
    // alongside the table. Absent seat → identical to the original per-table URL (unchanged).
    const seatQs = (seat !== null && seat !== undefined && String(seat).trim() !== '')
      ? `&seat=${String(seat).trim()}` : '';
    if (restaurant.subdomainEnabled && restaurant.subdomain) {
      const base = isDev
        ? `http://${restaurant.subdomain}.localhost:3002`
        : `https://${restaurant.subdomain}.dineopen.com`;
      return `${base}/placeorder?restaurant=${restaurant.id}&table=${tableName}${seatQs}`;
    }
    const base = process.env.NEXT_PUBLIC_FRONTEND_URL || 'https://www.dineopen.com';
    return `${base}/placeorder?restaurant=${restaurant.id}&table=${tableName}${seatQs}`;
  };

  // One restaurant-level TAKEAWAY QR — no table/chair. It carries &orderType=takeaway so the
  // ordering page opens the menu in takeaway mode; table/seat are never required to place it.
  const getTakeawayQRUrl = () => {
    const isDev = process.env.NODE_ENV === 'development';
    const qs = `restaurant=${restaurant.id}&orderType=takeaway`;
    if (restaurant.subdomainEnabled && restaurant.subdomain) {
      const base = isDev ? `http://${restaurant.subdomain}.localhost:3002` : `https://${restaurant.subdomain}.dineopen.com`;
      return `${base}/placeorder?${qs}`;
    }
    const base = process.env.NEXT_PUBLIC_FRONTEND_URL || 'https://www.dineopen.com';
    return `${base}/placeorder?${qs}`;
  };

  const allTables = floors.flatMap(floor =>
    (floor.tables || []).map(table => ({
      ...table,
      floorName: floor.name,
      floorId: floor.id || null,
      floor: floor.name,
      tableName: table.name || table.number || table.id,
    }))
  );

  useEffect(() => {
    if (!isOpen) return;
    const generateAll = async () => {
      const map = new Map();
      for (const table of allTables) {
        try {
          const url = getQRUrl(table.tableName);
          const dataUrl = await QRCode.toDataURL(url, { width: 200, margin: 1, color: { dark: '#1f2937', light: '#ffffff' } });
          map.set(table.tableName, dataUrl);
        } catch (e) {
          console.error('QR generation failed for', table.tableName, e);
        }
      }
      setQrCodes(new Map(map));
    };
    generateAll();
  }, [isOpen, floors]);

  // Bulk per-seat QRs — one QR per chair of every table (?table=N&seat=M). Generated lazily
  // when the owner switches to "Per Seat" mode. Scanning one prefills BOTH table and seat
  // (same code path as the per-table QR — the ordering page reads ?seat= too).
  useEffect(() => {
    if (!isOpen || qrMode !== 'seat') return;
    let cancelled = false;
    const generateSeats = async () => {
      setSeatGenLoading(true);
      const map = new Map();
      for (const table of allTables) {
        const seats = seatQrCountOf(table);
        const disabled = disabledSeatsOf(table);
        for (let s = 1; s <= seats; s++) {
          if (disabled.has(seatLabel(s))) continue; // chair removed by owner
          try {
            const url = getQRUrl(table.tableName, seatLabel(s));
            const dataUrl = await QRCode.toDataURL(url, { width: 200, margin: 1, color: { dark: '#1f2937', light: '#ffffff' } });
            map.set(`${table.tableName}::${s}`, dataUrl);
          } catch (e) { console.error('Seat QR generation failed for', table.tableName, 'seat', seatLabel(s), e); }
        }
      }
      if (!cancelled) { setSeatQrCodes(new Map(map)); setSeatGenLoading(false); }
    };
    generateSeats();
    return () => { cancelled = true; };
  }, [isOpen, qrMode, floors]);

  // Generate the single takeaway QR when that mode is selected.
  useEffect(() => {
    if (!isOpen || qrMode !== 'takeaway') return;
    QRCode.toDataURL(getTakeawayQRUrl(), { width: 260, margin: 1, color: { dark: '#1f2937', light: '#ffffff' } })
      .then(setTakeawayQr).catch(e => console.error('Takeaway QR generation failed', e));
  }, [isOpen, qrMode, restaurant.id]);

  const selectedCustomTable = allTables.find(t => String(t.id) === String(customTableId)) || null;

  const generateCustomQR = async () => {
    if (!selectedCustomTable) return;
    try {
      const tableName = selectedCustomTable.tableName;
      const seat = (customSeat || '').trim();
      const url = getQRUrl(tableName, seat || null);
      const dataUrl = await QRCode.toDataURL(url, { width: 200, margin: 1, color: { dark: '#1f2937', light: '#ffffff' } });
      setCustomQR({ name: tableName, seat: seat || null, dataUrl, url });
    } catch (e) {
      console.error('Custom QR generation failed', e);
    }
  };

  // Change a table's seat count (drives how many per-seat QRs it gets). Persists via updateTable,
  // then asks the parent to reload so the QR grids regenerate. Clamp 1..50.
  const setTableCapacity = async (table, nextCap) => {
    const cap = Math.max(1, Math.min(50, parseInt(nextCap, 10) || 1));
    if (cap === seatCountOf(table)) return;
    setSavingTableId(table.id); setTableActionErr('');
    try {
      await apiClient.updateTable(table.id, { name: table.tableName, capacity: cap }, restaurant.id);
      if (onTablesChanged) await onTablesChanged();
    } catch (e) {
      setTableActionErr(e?.message || 'Could not update seats');
    } finally { setSavingTableId(null); }
  };

  const removeTable = async (table) => {
    setSavingTableId(table.id); setTableActionErr('');
    try {
      await apiClient.deleteTable(table.id, restaurant.id);
      setDeleteConfirmId(null);
      if (onTablesChanged) await onTablesChanged();
    } catch (e) {
      setTableActionErr(e?.message || 'Could not remove table');
    } finally { setSavingTableId(null); }
  };

  // Delete/restore a SPECIFIC chair's QR (persisted as table.disabledSeats so it survives reloads).
  const deleteSeat = async (table, label) => {
    const next = Array.from(new Set([...(table.disabledSeats || []).map(String), String(label)]));
    setSavingTableId(table.id); setTableActionErr('');
    try {
      await apiClient.updateTable(table.id, { name: table.tableName, disabledSeats: next }, restaurant.id);
      if (onTablesChanged) await onTablesChanged();
    } catch (e) { setTableActionErr(e?.message || 'Could not delete chair'); }
    finally { setSavingTableId(null); }
  };
  const restoreSeat = async (table, label) => {
    const next = (table.disabledSeats || []).map(String).filter(l => l !== String(label));
    setSavingTableId(table.id); setTableActionErr('');
    try {
      await apiClient.updateTable(table.id, { name: table.tableName, disabledSeats: next }, restaurant.id);
      if (onTablesChanged) await onTablesChanged();
    } catch (e) { setTableActionErr(e?.message || 'Could not restore chair'); }
    finally { setSavingTableId(null); }
  };

  // Multi-select bulk delete of tables (Per Table view) — covers "selected tables" and "all".
  const toggleSelectTable = (id) => setSelectedTableIds(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allSelected = allTables.length > 0 && allTables.every(t => selectedTableIds.has(t.id));
  const toggleSelectAll = () => setSelectedTableIds(allSelected ? new Set() : new Set(allTables.map(t => t.id)));
  const bulkDeleteSelected = async () => {
    if (selectedTableIds.size === 0) return;
    setBulkDeleting(true); setTableActionErr('');
    try {
      for (const id of Array.from(selectedTableIds)) {
        await apiClient.deleteTable(id, restaurant.id);
      }
      setSelectedTableIds(new Set());
      if (onTablesChanged) await onTablesChanged();
    } catch (e) { setTableActionErr(e?.message || 'Bulk delete failed'); }
    finally { setBulkDeleting(false); }
  };

  const downloadQR = (dataUrl, tableName) => {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `QR-Table-${tableName}.png`;
    a.click();
  };

  const copyUrl = (tableName) => {
    const url = getQRUrl(tableName);
    navigator.clipboard.writeText(url);
    setCopiedTable(tableName);
    setTimeout(() => setCopiedTable(null), 2000);
  };

  const downloadAll = async () => {
    for (const table of allTables) {
      const dataUrl = qrCodes.get(table.tableName);
      if (dataUrl) {
        downloadQR(dataUrl, table.tableName);
        await new Promise(r => setTimeout(r, 300));
      }
    }
  };

  const downloadAllSeats = async () => {
    for (const table of allTables) {
      const seats = seatQrCountOf(table);
      const disabled = disabledSeatsOf(table);
      for (let s = 1; s <= seats; s++) {
        if (disabled.has(seatLabel(s))) continue;
        const dataUrl = seatQrCodes.get(`${table.tableName}::${s}`);
        if (dataUrl) {
          downloadQR(dataUrl, `${table.tableName}-seat-${seatLabel(s)}`);
          await new Promise(r => setTimeout(r, 200));
        }
      }
    }
  };

  const totalSeats = allTables.reduce((sum, t) => sum + seatQrCountOf(t), 0);

  if (!isOpen) return null;

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 10003, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: 'white', borderRadius: '16px', width: '90vw', maxWidth: '900px', maxHeight: '90vh', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.15)' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '20px 24px', borderBottom: '1px solid #f3f4f6' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <FaQrcode size={20} color="#7c3aed" />
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#1f2937' }}>Table QR Codes</h2>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            {allTables.length > 0 && qrMode !== 'takeaway' && qrMode !== 'menus' && (
              <button onClick={qrMode === 'seat' ? downloadAllSeats : downloadAll} style={{
                display: 'flex', alignItems: 'center', gap: '6px', padding: '8px 16px', borderRadius: '10px',
                background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', border: 'none', color: 'white',
                fontSize: '13px', fontWeight: '600', cursor: 'pointer',
              }}>
                Download All ({qrMode === 'seat' ? totalSeats : allTables.length})
              </button>
            )}
            <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '6px', borderRadius: '8px', color: '#6b7280' }}>
              <FaTimes size={18} />
            </button>
          </div>
        </div>

        {/* Content */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
          {/* Custom QR Section */}
          <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#faf5ff', borderRadius: '12px', border: '1px solid #e9d5ff' }}>
            <h3 style={{ margin: '0 0 12px 0', fontSize: '14px', fontWeight: '600', color: '#6b21a8' }}>Generate Custom QR <span style={{ fontWeight: 400, color: '#9333ea' }}>(table, or table + seat/chair)</span></h3>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                value={customTableId}
                onChange={(e) => { setCustomTableId(e.target.value); setCustomSeat(''); setCustomQR(null); }}
                style={{
                  flex: 1, minWidth: '180px', padding: '10px 14px', border: '2px solid #e9d5ff', borderRadius: '10px',
                  fontSize: '14px', outline: 'none', backgroundColor: 'white', cursor: 'pointer',
                }}
              >
                <option value="">Select a table…</option>
                {allTables.map(t => (
                  <option key={t.id} value={t.id}>Table {t.tableName} · {t.floorName} · {seatCountOf(t)} seats</option>
                ))}
              </select>
              <select
                value={customSeat}
                onChange={(e) => setCustomSeat(e.target.value)}
                disabled={!selectedCustomTable}
                style={{
                  width: '170px', padding: '10px 14px', border: '2px solid #e9d5ff', borderRadius: '10px',
                  fontSize: '14px', outline: 'none', backgroundColor: selectedCustomTable ? 'white' : '#f3f4f6', cursor: selectedCustomTable ? 'pointer' : 'not-allowed',
                }}
              >
                <option value="">Whole table</option>
                {selectedCustomTable && Array.from({ length: seatQrCountOf(selectedCustomTable) }, (_, i) => seatLabel(i + 1)).map(l => (
                  <option key={l} value={l}>Seat {l}</option>
                ))}
              </select>
              <button onClick={generateCustomQR} disabled={!selectedCustomTable} style={{
                padding: '10px 20px', borderRadius: '10px', border: 'none', color: 'white',
                background: selectedCustomTable ? 'linear-gradient(135deg, #8b5cf6, #7c3aed)' : '#d1d5db',
                fontSize: '13px', fontWeight: '600', cursor: selectedCustomTable ? 'pointer' : 'not-allowed',
              }}>
                Generate
              </button>
            </div>
            {selectedCustomTable ? (
              <p style={{ margin: '8px 0 0', fontSize: '12px', color: '#15803d', fontWeight: 600 }}>✓ Existing table · {seatCountOf(selectedCustomTable)} seats{customSeat ? ` · Seat ${customSeat}` : ' · whole table'}</p>
            ) : (
              <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#9333ea' }}>Pick a table from your floors. To add a new table, close this and use “Add Table”.</p>
            )}
            {customQR && (
              <div style={{ marginTop: '16px', display: 'flex', alignItems: 'center', gap: '16px', padding: '12px', backgroundColor: 'white', borderRadius: '10px', border: '1px solid #e9d5ff' }}>
                <img src={customQR.dataUrl} alt={`QR for ${customQR.name}`} style={{ width: '120px', height: '120px', borderRadius: '8px' }} />
                <div style={{ flex: 1 }}>
                  <p style={{ margin: '0 0 4px 0', fontSize: '15px', fontWeight: '700', color: '#1f2937' }}>Table {customQR.name}{customQR.seat ? ` · Seat ${customQR.seat}` : ''}</p>
                  <p style={{ margin: '0 0 12px 0', fontSize: '11px', color: '#6b7280', wordBreak: 'break-all' }}>{customQR.url}</p>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    <button onClick={() => downloadQR(customQR.dataUrl, customQR.seat ? `${customQR.name}-seat-${customQR.seat}` : customQR.name)} style={{
                      padding: '6px 14px', borderRadius: '8px', border: '1px solid #e9d5ff', backgroundColor: 'white',
                      fontSize: '12px', fontWeight: '600', color: '#7c3aed', cursor: 'pointer',
                    }}>
                      Download
                    </button>
                    <button onClick={() => { navigator.clipboard.writeText(customQR.url); setCopiedTable(customQR.name); setTimeout(() => setCopiedTable(null), 2000); }} style={{
                      padding: '6px 14px', borderRadius: '8px', border: '1px solid #e9d5ff', backgroundColor: 'white',
                      fontSize: '12px', fontWeight: '600', color: '#7c3aed', cursor: 'pointer',
                    }}>
                      {copiedTable === customQR.name ? 'Copied!' : 'Copy URL'}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {tableActionErr && (
            <div style={{ marginBottom: '12px', padding: '8px 12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#dc2626', fontSize: '12px', fontWeight: 600 }}>{tableActionErr}</div>
          )}

          {/* QR mode toggle: one per table, or one per seat/chair */}
          {(
            <div style={{ display: 'inline-flex', gap: '4px', padding: '4px', background: '#f3f4f6', borderRadius: '10px', marginBottom: '16px' }}>
              {[{ id: 'table', label: 'Per Table' }, { id: 'seat', label: 'Per Seat / Chair' }, { id: 'takeaway', label: 'Takeaway' }, { id: 'menus', label: 'QR menus' }].map(opt => (
                <button key={opt.id} onClick={() => setQrMode(opt.id)} style={{
                  padding: '7px 16px', borderRadius: '8px', border: 'none', cursor: 'pointer', fontSize: '13px', fontWeight: 600,
                  background: qrMode === opt.id ? '#fff' : 'transparent', color: qrMode === opt.id ? '#7c3aed' : '#6b7280',
                  boxShadow: qrMode === opt.id ? '0 1px 3px rgba(0,0,0,0.12)' : 'none',
                }}>{opt.label}</button>
              ))}
            </div>
          )}

          {/* All Tables Grid */}
          {qrMode === 'menus' ? (
            <QrMenusPanel restaurant={restaurant} />
          ) : qrMode === 'takeaway' ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px', padding: '12px 0 24px' }}>
              <div style={{ padding: '20px', background: '#fafafa', borderRadius: '16px', border: '1px solid #f3f4f6', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', maxWidth: '320px' }}>
                {takeawayQr ? (
                  <img src={takeawayQr} alt="Takeaway QR" style={{ width: '220px', height: '220px', borderRadius: '10px' }} />
                ) : (
                  <div style={{ width: '220px', height: '220px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#f3f4f6', borderRadius: '10px' }}><FaSpinner size={24} color="#9ca3af" className="animate-spin" /></div>
                )}
                <p style={{ margin: 0, fontSize: '16px', fontWeight: 800, color: '#1f2937' }}>Takeaway</p>
                <p style={{ margin: 0, fontSize: '12px', color: '#6b7280', textAlign: 'center' }}>Scan to open the menu and order for takeaway — no table or seat needed.</p>
                <div style={{ display: 'flex', gap: '8px', width: '100%' }}>
                  <button onClick={() => takeawayQr && downloadQR(takeawayQr, 'Takeaway')} disabled={!takeawayQr} style={{ flex: 1, padding: '8px 0', borderRadius: '8px', border: '1px solid #e5e7eb', background: '#fff', fontSize: '12px', fontWeight: 600, color: takeawayQr ? '#374151' : '#d1d5db', cursor: takeawayQr ? 'pointer' : 'not-allowed' }}>Download</button>
                  <button onClick={() => { try { navigator.clipboard.writeText(getTakeawayQRUrl()); } catch (e) {} }} style={{ flex: 1, padding: '8px 0', borderRadius: '8px', border: '1px solid #e5e7eb', background: '#fff', fontSize: '12px', fontWeight: 600, color: '#374151', cursor: 'pointer' }}>Copy link</button>
                </div>
              </div>
            </div>
          ) : allTables.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '40px', color: '#9ca3af' }}>
              <FaQrcode size={40} style={{ marginBottom: '12px', opacity: 0.3 }} />
              <p style={{ fontSize: '14px', fontWeight: '500' }}>No tables found. Add tables first to generate QR codes.</p>
            </div>
          ) : qrMode === 'table' ? (
            <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '12px', flexWrap: 'wrap' }}>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#374151', cursor: 'pointer', fontWeight: 600 }}>
                <input type="checkbox" checked={allSelected} onChange={toggleSelectAll} /> Select all ({allTables.length})
              </label>
              {selectedTableIds.size > 0 && (
                <button onClick={bulkDeleteSelected} disabled={bulkDeleting} style={{ padding: '6px 14px', borderRadius: '8px', border: 'none', background: '#ef4444', color: '#fff', fontSize: '12px', fontWeight: 700, cursor: bulkDeleting ? 'not-allowed' : 'pointer' }}>
                  {bulkDeleting ? 'Deleting…' : `Delete selected (${selectedTableIds.size})`}
                </button>
              )}
              {selectedTableIds.size > 0 && !bulkDeleting && (
                <button onClick={() => setSelectedTableIds(new Set())} style={{ background: 'none', border: 'none', color: '#6b7280', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}>Clear</button>
              )}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '16px' }}>
              {allTables.map(table => {
                const dataUrl = qrCodes.get(table.tableName);
                return (
                  <div key={`${table.floorName}-${table.tableName}`} style={{
                    padding: '16px', backgroundColor: selectedTableIds.has(table.id) ? '#faf5ff' : '#fafafa', borderRadius: '12px', border: selectedTableIds.has(table.id) ? '2px solid #a855f7' : '1px solid #f3f4f6',
                    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px',
                  }}>
                    <label style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '11px', color: '#6b7280', cursor: 'pointer', fontWeight: 600 }}>
                      <input type="checkbox" checked={selectedTableIds.has(table.id)} onChange={() => toggleSelectTable(table.id)} /> Select
                    </label>
                    {dataUrl ? (
                      <img src={dataUrl} alt={`QR for ${table.tableName}`} style={{ width: '140px', height: '140px', borderRadius: '8px' }} />
                    ) : (
                      <div style={{ width: '140px', height: '140px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6', borderRadius: '8px' }}>
                        <FaSpinner size={20} color="#9ca3af" className="animate-spin" />
                      </div>
                    )}
                    <p style={{ margin: 0, fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>Table {table.tableName}</p>
                    <p style={{ margin: 0, fontSize: '11px', color: '#6b7280' }}>{table.floorName}</p>
                    <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                      <button onClick={() => dataUrl && downloadQR(dataUrl, table.tableName)} disabled={!dataUrl} style={{
                        flex: 1, padding: '6px 0', borderRadius: '8px', border: '1px solid #e5e7eb', backgroundColor: 'white',
                        fontSize: '11px', fontWeight: '600', color: dataUrl ? '#374151' : '#d1d5db', cursor: dataUrl ? 'pointer' : 'not-allowed',
                      }}>
                        Download
                      </button>
                      <button onClick={() => copyUrl(table.tableName)} style={{
                        flex: 1, padding: '6px 0', borderRadius: '8px', border: '1px solid #e5e7eb', backgroundColor: 'white',
                        fontSize: '11px', fontWeight: '600', color: '#374151', cursor: 'pointer',
                      }}>
                        {copiedTable === table.tableName ? 'Copied!' : 'Copy URL'}
                      </button>
                    </div>
                    {deleteConfirmId === table.id ? (
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'center', fontSize: '11px' }}>
                        <span style={{ color: '#ef4444', fontWeight: 600 }}>Delete table?</span>
                        <button onClick={() => removeTable(table)} disabled={savingTableId === table.id} style={{ padding: '4px 10px', borderRadius: '6px', border: 'none', background: '#ef4444', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{savingTableId === table.id ? '…' : 'Yes'}</button>
                        <button onClick={() => setDeleteConfirmId(null)} style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #e5e7eb', background: '#fff', color: '#6b7280', fontWeight: 600, cursor: 'pointer' }}>No</button>
                      </div>
                    ) : (
                      <button onClick={() => { setTableActionErr(''); setDeleteConfirmId(table.id); }} style={{ background: 'none', border: 'none', color: '#ef4444', fontSize: '11px', fontWeight: 600, cursor: 'pointer', padding: '2px' }}>Remove table</button>
                    )}
                  </div>
                );
              })}
            </div>
            </div>
          ) : (
            /* Per-seat / per-chair grid — grouped by table */
            <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
              {seatGenLoading && seatQrCodes.size === 0 ? (
                <div style={{ textAlign: 'center', padding: '40px', color: '#9ca3af' }}>
                  <FaSpinner size={22} className="animate-spin" style={{ marginBottom: '10px' }} />
                  <p style={{ fontSize: '14px', fontWeight: '500' }}>Generating one QR per seat…</p>
                </div>
              ) : allTables.map(table => (
                <div key={`seatgrp-${table.floorName}-${table.tableName}`}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', margin: '0 0 10px 0', flexWrap: 'wrap' }}>
                    <p style={{ margin: 0, fontSize: '14px', fontWeight: 700, color: '#1f2937' }}>
                      Table {table.tableName} <span style={{ fontWeight: 400, color: '#9ca3af' }}>· {table.floorName}</span>
                    </p>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '2px 6px', background: '#f3f4f6', borderRadius: '8px' }}>
                      <span style={{ fontSize: '11px', color: '#6b7280', fontWeight: 600 }}>Seats</span>
                      <button onClick={() => setTableCapacity(table, seatCountOf(table) - 1)} disabled={savingTableId === table.id || seatCountOf(table) <= 1} style={{ width: '22px', height: '22px', borderRadius: '6px', border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', fontWeight: 700, color: '#374151', lineHeight: 1 }}>−</button>
                      <span style={{ minWidth: '18px', textAlign: 'center', fontSize: '13px', fontWeight: 700, color: '#1f2937' }}>{savingTableId === table.id ? '…' : seatCountOf(table)}</span>
                      <button onClick={() => setTableCapacity(table, seatCountOf(table) + 1)} disabled={savingTableId === table.id || seatCountOf(table) >= 50} style={{ width: '22px', height: '22px', borderRadius: '6px', border: '1px solid #e5e7eb', background: '#fff', cursor: 'pointer', fontWeight: 700, color: '#374151', lineHeight: 1 }}>+</button>
                    </div>
                    {seatCountOf(table) > SEAT_QR_MAX && <span style={{ fontSize: '10.5px', color: '#b45309' }}>showing first {SEAT_QR_MAX} (A–Z)</span>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '12px' }}>
                    {Array.from({ length: seatQrCountOf(table) }, (_, i) => i + 1).filter(s => !disabledSeatsOf(table).has(seatLabel(s))).map(s => {
                      const dataUrl = seatQrCodes.get(`${table.tableName}::${s}`);
                      return (
                        <div key={`seat-${table.tableName}-${s}`} style={{ padding: '12px', backgroundColor: '#fafafa', borderRadius: '12px', border: '1px solid #f3f4f6', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '6px' }}>
                          {dataUrl ? (
                            <img src={dataUrl} alt={`QR Table ${table.tableName} Seat ${seatLabel(s)}`} style={{ width: '110px', height: '110px', borderRadius: '8px' }} />
                          ) : (
                            <div style={{ width: '110px', height: '110px', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f3f4f6', borderRadius: '8px' }}>
                              <FaSpinner size={16} color="#9ca3af" className="animate-spin" />
                            </div>
                          )}
                          <p style={{ margin: 0, fontSize: '13px', fontWeight: 700, color: '#1f2937' }}>Seat {seatLabel(s)}</p>
                          <div style={{ display: 'flex', gap: '6px', width: '100%' }}>
                            <button onClick={() => dataUrl && downloadQR(dataUrl, `${table.tableName}-seat-${seatLabel(s)}`)} disabled={!dataUrl} style={{
                              flex: 1, padding: '5px 0', borderRadius: '8px', border: '1px solid #e5e7eb', backgroundColor: 'white',
                              fontSize: '11px', fontWeight: 600, color: dataUrl ? '#374151' : '#d1d5db', cursor: dataUrl ? 'pointer' : 'not-allowed',
                            }}>Download</button>
                            <button onClick={() => deleteSeat(table, seatLabel(s))} disabled={savingTableId === table.id} title="Delete this chair's QR" style={{
                              padding: '5px 9px', borderRadius: '8px', border: '1px solid #fecaca', backgroundColor: '#fff', color: '#ef4444',
                              fontSize: '11px', fontWeight: 700, cursor: 'pointer',
                            }}>✕</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {(table.disabledSeats || []).length > 0 && (
                    <p style={{ margin: '8px 0 0', fontSize: '11.5px', color: '#9ca3af' }}>
                      Removed:{(table.disabledSeats || []).map(String).sort().map(l => (
                        <button key={l} onClick={() => restoreSeat(table, l)} disabled={savingTableId === table.id} style={{ margin: '0 4px', padding: '2px 8px', borderRadius: '999px', border: '1px dashed #cbd5e1', background: '#f8fafc', color: '#475569', fontSize: '11px', fontWeight: 600, cursor: 'pointer' }}>Seat {l} · restore</button>
                      ))}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};

// Quick-print bill summary from a SAVED order: pre-discount subtotal (sum of the lines), then the
// discount, service charge, additional charges, tax added on top, tip and round-off — the same
// rows the full bill shows — so the quick print adds up to the saved finalAmount.
function quickBillSummary(order) {
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const items = order?.items || [];
  const lineTotal = (it) => r2(Number(it.total) || (Number(it.price) || 0) * (Number(it.quantity) || 1));
  const subtotal = r2(items.reduce((s, it) => s + lineTotal(it), 0)) || r2(order?.subtotal || order?.totalAmount);
  const discount = r2(order?.totalDiscountAmount != null ? order.totalDiscountAmount
    : (Number(order?.discountAmount) || 0) + (Number(order?.manualDiscount) || 0) + (Number(order?.loyaltyDiscount) || 0) + (Number(order?.couponDiscount) || 0));
  const serviceCharge = r2(order?.serviceChargeAmount);
  const charges = (Array.isArray(order?.additionalCharges) ? order.additionalCharges : []).filter(c => c && Number(c.amount) > 0);
  const chargesTotal = r2(charges.reduce((s, c) => s + (Number(c.amount) || 0), 0));
  // Only tax added on top is part of the sum; tax inside the prices prints under the total.
  const taxLines = (order?.taxBreakdown || []).filter(t => t && !t.inclusive);
  const taxTotal = r2(taxLines.reduce((s, t) => s + (Number(t.amount) || 0), 0));
  const tip = r2(order?.tipAmount);
  const roundOff = r2(order?.roundOffAmount);
  const total = r2(order?.finalAmount || (subtotal - discount + serviceCharge + chargesTotal + taxTotal + tip + roundOff));
  return { items, lineTotal, subtotal, discount, serviceCharge, serviceChargeRate: order?.serviceChargeRate, charges, taxLines, tip, roundOff, total };
}

// The summary rows (between Subtotal and TOTAL) as bill HTML.
function quickBillRowsHtml(q, cs) {
  const esc = (v) => String(v == null ? '' : v).replace(/</g, '&lt;');
  const row = (label, amt) => `<div class="total-row"><span>${label}</span><span>${amt}</span></div>`;
  let h = '';
  if (q.discount > 0) h += row('Discount', `-${cs}${q.discount.toFixed(2)}`);
  if (q.serviceCharge > 0) h += row(`Service Charge${q.serviceChargeRate ? ` (${q.serviceChargeRate}%)` : ''}`, `${cs}${q.serviceCharge.toFixed(2)}`);
  for (const c of q.charges) h += row(`${esc(c.name || 'Charge')}${c.type === 'percent' && c.value ? ` (${c.value}%)` : ''}`, `${cs}${(Number(c.amount) || 0).toFixed(2)}`);
  for (const t of q.taxLines) h += row(`${esc(t.name)} (${t.rate}%)`, `${cs}${(Number(t.amount) || 0).toFixed(2)}`);
  if (q.tip > 0) h += row('Tip', `${cs}${q.tip.toFixed(2)}`);
  if (q.roundOff !== 0) h += row('Round Off', `${q.roundOff > 0 ? '+' : ''}${cs}${q.roundOff.toFixed(2)}`);
  return h;
}

const TableManagement = () => {
  const router = useRouter();
  const { isLoading } = useLoading();
  const { getCurrencySymbol } = useCurrency();
  const { isOnline } = useNetworkStatus();
  const { showSuccess, showError, showWarning, NotificationContainer } = useNotification();
  const [currentLanguage, setCurrentLanguage] = useState('en');

  useEffect(() => {
    setCurrentLanguage(getCurrentLanguage());
    const handleLanguageChange = (e) => setCurrentLanguage(e.detail.language);
    window.addEventListener('languageChanged', handleLanguageChange);
    return () => window.removeEventListener('languageChanged', handleLanguageChange);
  }, []);

  // ── State ──────────────────────────────────────────────
  const [floors, setFloors] = useState([]);
  const [selectedRestaurant, setSelectedRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [backgroundLoading, setBackgroundLoading] = useState(false);
  const [error, setError] = useState('');
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' ? window.innerWidth <= 768 : false);
  const isMobileEmbed = isMobile && typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__;
  const [mobileGridCols, setMobileGridCols] = useState(() => {
    if (typeof window !== 'undefined') return localStorage.getItem('tableGridCols') || '3';
    return '3';
  });
  const [userRole, setUserRole] = useState(null);
  const [activeMainTab, setActiveMainTab] = useState('tables');
  const [pusherRefreshSignal, setPusherRefreshSignal] = useState(0);

  // Print state
  const [printSettings, setPrintSettings] = useState(null);
  const [printingTables, setPrintingTables] = useState({});
  const [printDropdownTable, setPrintDropdownTable] = useState(null);
  // KRA-aware bill printing (shared hook) — a completed bill on a Kenya eTIMS store fiscalises +
  // prints the fiscal receipt; a pre-bill / non-Kenya / eTIMS-off prints plainly, as before.
  const { printBill: printBillKra, KraPrompt } = useEtimsBillPrint();

  // Billing modal data (loaded lazily when modal opens)
  const [taxSettings, setTaxSettings] = useState(null);
  const [menuItemsRaw, setMenuItems] = useState(null);
  // Menu timings: items outside their hours show as unavailable (display copy — never saved back)
  const menuItems = useTimedMenu(menuItemsRaw, selectedRestaurant);


  // Floor filter
  const [selectedFloorId, setSelectedFloorId] = useState('all');

  // Modal states
  const [showAddModal, setShowAddModal] = useState(false);
  const [showAddFloor, setShowAddFloor] = useState(false);
  const [editTableModal, setEditTableModal] = useState(null);   // { id, name, capacity }
  const [deleteTableConfirm, setDeleteTableConfirm] = useState(null); // { tableId, name }
  const [tableCfgSaving, setTableCfgSaving] = useState(false);
  const [showEditFloor, setShowEditFloor] = useState(false);
  const [showQRModal, setShowQRModal] = useState(false);
  // Turn-time analytics panel
  const [showTurnTimes, setShowTurnTimes] = useState(false);
  const [turnTimeData, setTurnTimeData] = useState(null);
  const [turnTimeLoading, setTurnTimeLoading] = useState(false);
  const [turnTimeError, setTurnTimeError] = useState(null);
  // Merge tables
  const [showMergeModal, setShowMergeModal] = useState(false);
  const [mergeSelection, setMergeSelection] = useState([]); // selected table ids (first = primary)
  const [mergeSaving, setMergeSaving] = useState(false);
  const [unmergeConfirm, setUnmergeConfirm] = useState(null); // { primaryTableId, name }
  // Split table into sub-tables (7 → 7A/7B/7C)
  const [splitModalTable, setSplitModalTable] = useState(null); // parent table being split
  const [splitCount, setSplitCount] = useState(3);
  const [splitSaving, setSplitSaving] = useState(false);
  const [unsplitConfirm, setUnsplitConfirm] = useState(null); // { tableId, name }
  // Server assignment
  const [waiters, setWaiters] = useState([]);
  const [assignServerTable, setAssignServerTable] = useState(null); // table being assigned
  const [assignMode, setAssignMode] = useState('assign'); // 'assign' | 'transfer' (hand the running order to another server)
  const [assignSaving, setAssignSaving] = useState(false);
  const [myTablesOnly, setMyTablesOnly] = useState(false);
  // Floor-plan view
  const [viewMode, setViewMode] = useState('grid'); // 'grid' | 'floorplan'
  const [cardSize, setCardSize] = useTableCardSize();
  // Focus mode: left menu hidden + one thin top bar, so staff only see the tables.
  const [tablesFocus, setTablesFocus] = useTablesFocus();
  const focusOn = tablesFocus && !isMobileEmbed;
  useHideFloatingButtons(!isMobileEmbed);
  // Walk-in waitlist
  const [showWaitlist, setShowWaitlist] = useState(false);
  const [waitlist, setWaitlist] = useState([]);
  const [waitlistLoading, setWaitlistLoading] = useState(false);
  const [waitlistSaving, setWaitlistSaving] = useState(false);
  const [waitlistForm, setWaitlistForm] = useState({ name: '', phone: '', partySize: 2, quotedWait: '' });
  // Live 'now' tick — re-renders the waitlist every 30s so the wait timers stay current.
  const [nowTick, setNowTick] = useState(0);
  const [editWaitId, setEditWaitId] = useState(null);
  const [editWaitForm, setEditWaitForm] = useState({ name: '', phone: '', partySize: 2, quotedWait: '' });
  const startEditWait = (entry) => {
    setEditWaitId(entry.id);
    setEditWaitForm({ name: entry.name || '', phone: entry.phone || '', partySize: entry.partySize || 1, quotedWait: entry.quotedWait ?? '' });
  };
  const saveEditWait = async () => {
    if (!selectedRestaurant?.id || !editWaitId) return;
    setWaitlistSaving(true);
    try {
      await apiClient.updateWaitlist(selectedRestaurant.id, editWaitId, {
        name: editWaitForm.name.trim(),
        phone: editWaitForm.phone.trim() || null,
        partySize: Number(editWaitForm.partySize) || 1,
        quotedWait: editWaitForm.quotedWait === '' ? null : Number(editWaitForm.quotedWait),
      });
      setEditWaitId(null);
      await loadWaitlist();
    } catch (e) { showError(e.message || 'Failed to save changes'); }
    finally { setWaitlistSaving(false); }
  };
  useEffect(() => {
    if (!showWaitlist) return;
    const iv = setInterval(() => setNowTick((t) => t + 1), 30000);
    return () => clearInterval(iv);
  }, [showWaitlist]);
  const [showBookingForm, setShowBookingForm] = useState(false);
  const [selectedTable, setSelectedTable] = useState(null);
  const [bookingFromHeader, setBookingFromHeader] = useState(false);
  const [selectedFloorForTable, setSelectedFloorForTable] = useState(null);
  const [editingFloor, setEditingFloor] = useState(null);
  const [addMode, setAddMode] = useState('single');
  const [bookingStep, setBookingStep] = useState(1);
  const [bookingSubmitting, setBookingSubmitting] = useState(false);
  const [actionLoading, setActionLoading] = useState(false); // loading for add/edit table, floor, reset, status change
  const actionLockRef = useRef(false); // prevent double-click on add/bulk actions
  const lastFloorFetchRef = useRef(0);
  // Monotonic guard so a SLOW/older loadFloorsAndTables response can never overwrite a
  // newer one (or an optimistic reset). Over the LAN (local-server mode) a refresh can
  // resolve out of order and clobber fresh state — this makes the latest load always win.
  const loadSeqRef = useRef(0);
  // Optimistic table-status overrides (short TTL) so a LAGGING getFloors refetch can't revert
  // an occupancy/status we just applied from a live event. Mirrors the dashboard's guard.
  const optimisticTableOverridesRef = useRef({});
  const applyTableOverrides = (floorsData) => {
    if (!Array.isArray(floorsData)) return floorsData;
    const overrides = optimisticTableOverridesRef.current;
    const now = Date.now();
    for (const k of Object.keys(overrides)) if (overrides[k].expiresAt < now) delete overrides[k];
    if (Object.keys(overrides).length === 0) return floorsData;
    return floorsData.map(floor => ({
      ...floor,
      tables: (floor.tables || []).map(t => {
        const ov = overrides[`${floor.id || ''}_${t.id}`] || overrides[String(t.id)] || overrides[String(t.name)];
        if (!ov) return t;
        const { expiresAt, ...data } = ov;
        return { ...t, ...data };
      }),
    }));
  };
  const [hoveredTableId, setHoveredTableId] = useState(null);
  const [floorModalTab, setFloorModalTab] = useState('details'); // 'details' | 'order'
  const [floorOrderList, setFloorOrderList] = useState([]); // for reordering
  const [savingFloorOrder, setSavingFloorOrder] = useState(false);

  // Rearrange tables (drag-drop) — owner/admin/cashier only
  const [showRearrange, setShowRearrange] = useState(false);
  const [rearrangeFloorId, setRearrangeFloorId] = useState(null);
  const [rearrangeList, setRearrangeList] = useState([]); // [{ id, name }] in display order
  const [savingRearrange, setSavingRearrange] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);

  // Quick view modal
  const [quickViewOrder, setQuickViewOrder] = useState(null);
  const [quickViewLoading, setQuickViewLoading] = useState(null);

  // Billing modal state (shared component)
  const [billingModalOpen, setBillingModalOpen] = useState(false);
  const [billingModalTable, setBillingModalTable] = useState(null);

  // Move order modal
  const [moveModalTable, setMoveModalTable] = useState(null);
  const posSettings = selectedRestaurant?.posSettings || {};

  // Per-chair ordering ('chair' mode): a table can hold a SEPARATE open order per
  // chair. When 2+ chairs are running on one table, we render one mini-card per chair
  // (see ChairCluster) instead of a single table card. `chairOrdersByTable` maps a
  // lowercased table name -> its open orders (each carrying chairNumber). Fetched only
  // in chair mode, so non-chair restaurants make zero extra calls and are unchanged.
  const chairModeEnabled = posSettings.seatOrdering === 'chair';
  const [chairOrdersByTable, setChairOrdersByTable] = useState({});

  useEffect(() => {
    if (!chairModeEnabled || !selectedRestaurant?.id) { setChairOrdersByTable({}); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await apiClient.getOpenOrders(selectedRestaurant.id);
        if (cancelled) return;
        const map = {};
        (res?.openOrders || []).forEach((o) => {
          const tname = String(o?.tableNumber ?? o?.customerInfo?.tableNumber ?? '').trim();
          if (!tname) return;
          const key = tname.toLowerCase();
          (map[key] = map[key] || []).push(o);
        });
        setChairOrdersByTable(map);
      } catch { if (!cancelled) setChairOrdersByTable({}); }
    })();
    return () => { cancelled = true; };
  }, [chairModeEnabled, selectedRestaurant?.id, pusherRefreshSignal]);

  // Dropdown state
  const [activeDropdown, setActiveDropdown] = useState(null);

  // Form states
  const [newFloor, setNewFloor] = useState({ name: '', description: '', section: '', areaChargeType: 'none', areaChargeValue: '' });
  const [newTable, setNewTable] = useState({ name: '', capacity: 4, type: 'regular', floorId: null });
  const [bulkTableData, setBulkTableData] = useState({ fromNumber: '', toNumber: '', capacity: 4, floorId: null });
  const [bookingData, setBookingData] = useState({
    customerName: '', customerPhone: '', partySize: 2,
    bookingDate: '', bookingTime: '', bookingEndTime: '', mealType: 'lunch', notes: ''
  });
  // #19 — multiple tables can be reserved in one booking. Seeded with the clicked table.
  const [reserveTableIds, setReserveTableIds] = useState([]);
  // #1b — Merge Bills: combine several occupied tables' orders into one settleable bill.
  const [showMergeBillsModal, setShowMergeBillsModal] = useState(false);
  const [selectedBillTableIds, setSelectedBillTableIds] = useState([]);
  const [mergingBills, setMergingBills] = useState(false);

  // Time slots & availability
  const [availableTimeSlots, setAvailableTimeSlots] = useState([]);
  const [selectedTimeSlot, setSelectedTimeSlot] = useState('');
  const [availableTablesForDate, setAvailableTablesForDate] = useState([]);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [availabilityStats, setAvailabilityStats] = useState({ totalTables: 0, availableTables: 0, reservedTables: 0 });

  // Date-based table status
  const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
  const [tableStatusesForDate, setTableStatusesForDate] = useState({});
  const [loadingTableStatuses, setLoadingTableStatuses] = useState(false);

  // Bookings for date
  const [bookingsForDate, setBookingsForDate] = useState([]);
  const [loadingBookings, setLoadingBookings] = useState(false);
  const [bookingScope, setBookingScope] = useState('day'); // 'day' (selected date) | 'upcoming' (next 60d)

  const scrollContainerRef = useRef(null);
  const userData = (() => { try { return JSON.parse(localStorage.getItem('user') || '{}'); } catch { return {}; } })();
  const userPageAccess = getEffectivePageAccess(userData); // latest permissions, else login copy
  const canAddTable = canPerform(userData, userPageAccess, 'tables', 'add');
  const canEditTable = canPerform(userData, userPageAccess, 'tables', 'update');
  const canDeleteTable = canPerform(userData, userPageAccess, 'tables', 'delete');
  const canResetTables = canPerform(userData, userPageAccess, 'tables', 'reset');
  // Can this person complete bills? Same two checks as the POS Complete Billing button: their own
  // Complete Bill permission + the "Complete Billing" roles (owner / admin always). If not, the
  // owner's Billing setting decides what the table card shows instead of Bill (default: Bill, as before).
  const tableBillMode = (() => {
    const role = String(userData?.role || '').toLowerCase();
    if (role === 'owner' || role === 'admin') return 'bill';
    const bs = selectedRestaurant?.billingSettings || {};
    const roles = Array.isArray(bs.completeBillingRoles) ? bs.completeBillingRoles : [];
    const key = (r) => String(r || '').trim().replace(/\s+/g, ' ').toLowerCase();
    const roleOk = !roles.length || roles.some((r) => key(r) === key(role));
    const canBill = canPerform(userData, userPageAccess, 'orders', 'completeBill') && roleOk;
    if (canBill) return 'bill';
    return ['prebill', 'hide'].includes(bs.tableBillButtonNoAccess) ? bs.tableBillButtonNoAccess : 'bill';
  })();
  const canManageTables = canAddTable || canEditTable || canDeleteTable;
  // Editing a table's name/config and deleting a table require the "manage"
  // capability. Owner/admin have it by default (canPerform returns true for
  // them); an owner can also grant `tables.manage` to any other role (cashier,
  // waiter…) via the staff permission editor. This is distinct from status
  // changes like Service/Clean, which staff can do.
  const canEditTableConfig = canPerform(userData, userPageAccess, 'tables', 'manage');

  // Timer tick to keep elapsed times updated (every 60s)
  const [, setTick] = useState(0);
  useEffect(() => {
    const interval = setInterval(() => setTick(t => t + 1), 60000);
    return () => clearInterval(interval);
  }, []);

  // Load the waiter/server roster (for server assignment + transfer).
  useEffect(() => {
    if (!selectedRestaurant?.id) return;
    apiClient.getWaiters(selectedRestaurant.id)
      .then(res => setWaiters(res?.waiters || []))
      .catch(() => setWaiters([]));
  }, [selectedRestaurant?.id]);

  // Load the waitlist (for the badge count + panel). Refreshes on the timer tick.
  const loadWaitlist = useCallback(async () => {
    if (!selectedRestaurant?.id) return;
    try {
      const res = await apiClient.getWaitlist(selectedRestaurant.id);
      setWaitlist(res?.waitlist || []);
    } catch { /* leave as-is */ }
  }, [selectedRestaurant?.id]);
  useEffect(() => { loadWaitlist(); }, [loadWaitlist]);

  // ── Status config (matching dashboard POS cards) ───────
  const statusConfig = {
    available: { color: '#10b981', bg: '#f0fdf4', text: '#166534', label: t('tables.statusAvailable'), icon: FaChair, border: '#10b981' },
    occupied: { color: '#f59e0b', bg: '#fffbeb', text: '#92400e', label: t('tables.statusOccupied'), icon: FaUsers, border: '#fcd34d' },
    serving: { color: '#8b5cf6', bg: '#f5f3ff', text: '#6d28d9', label: t('tables.statusServing'), icon: FaUtensils, border: '#8b5cf6' },
    reserved: { color: '#3b82f6', bg: '#eff6ff', text: '#1e40af', label: t('tables.statusReserved'), icon: FaClock, border: '#3b82f6' },
    cleaning: { color: '#6b7280', bg: '#f3f4f6', text: '#475569', label: t('tables.statusCleaning'), icon: FaTools, border: '#9ca3af' },
    'out-of-service': { color: '#ef4444', bg: '#fef2f2', text: '#991b1b', label: t('tables.statusOutOfService'), icon: FaBan, border: '#ef4444' },
    merged: { color: '#0ea5e9', bg: '#f0f9ff', text: '#075985', label: 'Merged', icon: FaLayerGroup, border: '#7dd3fc' },
    split: { color: '#7c3aed', bg: '#faf5ff', text: '#5b21b6', label: 'Split', icon: FaColumns, border: '#c4b5fd' },
  };
  const getTableStatusInfo = (status) => statusConfig[status] || statusConfig.available;

  // ── Time slots ─────────────────────────────────────────
  const generateTimeSlots = () => {
    const slots = [];
    for (let hour = 10; hour <= 23; hour++) {
      for (let minute = 0; minute < 60; minute += 30) {
        const time = new Date();
        time.setHours(hour, minute, 0, 0);
        slots.push({
          value: time.toTimeString().slice(0, 5),
          display: time.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }),
          available: true
        });
      }
    }
    return slots;
  };

  // ── API: Fetch availability ────────────────────────────
  const fetchAvailabilityForDate = async (date) => {
    if (!selectedRestaurant?.id || !date) return;
    try {
      setLoadingAvailability(true);
      const response = await apiClient.request(`/api/bookings/availability/${selectedRestaurant.id}?date=${date}`, { method: 'GET' });
      if (response.success) {
        setAvailableTablesForDate(response.availableTables || []);
        setAvailableTimeSlots(response.timeSlots || generateTimeSlots());
        setAvailabilityStats(response.stats || computeStats());
      } else {
        setAvailableTablesForDate(allTables);
        setAvailableTimeSlots(generateTimeSlots());
        setAvailabilityStats(computeStats());
      }
    } catch (err) {
      console.error('Error fetching availability:', err);
      setAvailableTablesForDate(allTables);
      setAvailableTimeSlots(generateTimeSlots());
      setAvailabilityStats(computeStats());
    } finally {
      setLoadingAvailability(false);
    }
  };

  const computeStats = () => {
    const all = floors.flatMap(f => f.tables || []);
    return {
      totalTables: all.length,
      availableTables: all.filter(t => t.status === 'available').length,
      reservedTables: all.filter(t => t.status === 'reserved').length,
    };
  };

  const allTables = useMemo(() => floors.flatMap(f => f.tables || []), [floors]);

  // ── API: Fetch table statuses for date ─────────────────
  const fetchTableStatusesForDate = async (date) => {
    if (!selectedRestaurant?.id || !date) return;
    try {
      setLoadingTableStatuses(true);
      const response = await apiClient.request(`/api/bookings/availability/${selectedRestaurant.id}?date=${date}`, { method: 'GET' });
      if (response.success) {
        const statusMap = {};
        response.availableTables?.forEach(table => { statusMap[table.id] = 'available'; });
        floors.forEach(floor => {
          floor.tables?.forEach(table => {
            if (!statusMap[table.id]) statusMap[table.id] = table.status;
          });
        });
        setTableStatusesForDate(statusMap);
      }
    } catch (err) {
      console.error('Error fetching table statuses for date:', err);
      const statusMap = {};
      floors.forEach(floor => { floor.tables?.forEach(table => { statusMap[table.id] = table.status; }); });
      setTableStatusesForDate(statusMap);
    } finally {
      setLoadingTableStatuses(false);
    }
  };

  // ── API: Fetch bookings for date ───────────────────────
  // The backend stores reservations as { customer:{name,phone}, guestCount, eventTime,
  // eventDate, tableIds, tables[], specialInstructions } — normalise to the flat shape the
  // list renders so names/party-size/time/table show instead of "Guest / ? guests".
  const normalizeBookings = (list) => (list || []).map(b => {
    const ids = Array.isArray(b.tableIds) ? b.tableIds : (b.tableId ? [b.tableId] : []);
    const names = (Array.isArray(b.tables) && b.tables.length)
      ? b.tables.map(x => x.name || x.id)
      : ids.map(id => allTables.find(tt => tt.id === id)?.name).filter(Boolean);
    return {
      ...b,
      customerName: b.customerName || b.customer?.name || '',
      customerPhone: b.customerPhone || b.customer?.phone || '',
      partySize: (b.partySize ?? b.guestCount) || null,
      bookingTime: b.bookingTime || b.eventTime || '',
      bookingEndTime: b.bookingEndTime || b.eventEndTime || '',
      bookingDate: (b.bookingDate || b.eventDate || '').slice(0, 10),
      tableId: ids[0] || null,
      tableIds: ids,
      tableNames: names,
      notes: b.notes || b.specialInstructions || '',
      status: b.status || 'confirmed',
    };
  });

  // "16:00" → "4:00 PM" for the reservations list.
  const fmtBookingTime = (hhmm) => {
    if (!hhmm) return '—';
    const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
    if (!m) return hhmm;
    let h = parseInt(m[1], 10); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12;
    return `${h}:${m[2]} ${ap}`;
  };

  const fetchBookingsForDate = async (date) => {
    if (!selectedRestaurant?.id || !date) return;
    try {
      setLoadingBookings(true);
      // "Upcoming" tab pulls today → +60d; the default "Day" tab pulls just the selected date.
      // (getBookings filters by startDate/endDate — a bare { date } was ignored, so the panel
      // used to show every booking regardless of the day.)
      const todayStr = new Date().toISOString().split('T')[0];
      let filters;
      if (bookingScope === 'upcoming') {
        const end = new Date(); end.setDate(end.getDate() + 60);
        filters = { startDate: todayStr, endDate: end.toISOString().split('T')[0] };
      } else {
        filters = { startDate: date, endDate: date };
      }
      const response = await apiClient.getBookings(selectedRestaurant.id, filters);
      if (response.bookings) {
        const norm = normalizeBookings(response.bookings)
          .sort((a, b) => `${a.bookingDate} ${a.bookingTime}`.localeCompare(`${b.bookingDate} ${b.bookingTime}`));
        setBookingsForDate(norm);
      }
    } catch (err) {
      console.error('Error fetching bookings:', err);
      setBookingsForDate([]);
    } finally {
      setLoadingBookings(false);
    }
  };

  // ── Effects ────────────────────────────────────────────
  useEffect(() => {
    const userData = localStorage.getItem('user');
    if (userData) { try { setUserRole(JSON.parse(userData).role); } catch {} }
  }, []);

  useEffect(() => {
    if (showBookingForm) {
      setBookingStep(1);
      // Use the already-set bookingDate (from selectedDate) or fall back to today
      const dateToUse = bookingData.bookingDate || new Date().toISOString().split('T')[0];
      if (!bookingData.bookingDate) {
        setBookingData(prev => ({ ...prev, bookingDate: dateToUse }));
      }
      fetchAvailabilityForDate(dateToUse);
    }
  }, [showBookingForm]);

  useEffect(() => {
    if (showBookingForm && bookingData.bookingDate) {
      fetchAvailabilityForDate(bookingData.bookingDate);
    }
  }, [bookingData.bookingDate]);

  // #19 — seed the multi-table selection with the clicked table whenever the reserve modal opens.
  useEffect(() => {
    if (showBookingForm) setReserveTableIds(selectedTable ? [selectedTable.id] : []);
  }, [showBookingForm, selectedTable]);

  useEffect(() => {
    if (selectedDate) {
      fetchTableStatusesForDate(selectedDate);
      fetchBookingsForDate(selectedDate);
    }
  }, [selectedDate, selectedRestaurant?.id]);

  // Re-pull the bookings list when the Day/Upcoming tab changes.
  useEffect(() => {
    if (selectedRestaurant?.id) fetchBookingsForDate(selectedDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookingScope]);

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

  useEffect(() => { loadInitialData(true); }, []);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (!document.hidden && selectedRestaurant?.id) {
        if (Date.now() - lastFloorFetchRef.current > 30000) {
          lastFloorFetchRef.current = Date.now();
          loadFloorsAndTables(selectedRestaurant.id, true);
        }
      }
    };
    const handleFocus = () => {
      if (selectedRestaurant?.id) {
        if (Date.now() - lastFloorFetchRef.current > 30000) {
          lastFloorFetchRef.current = Date.now();
          loadFloorsAndTables(selectedRestaurant.id, true);
        }
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', handleFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [selectedRestaurant?.id]);

  useEffect(() => {
    const handleRestaurantChange = () => loadInitialData();
    window.addEventListener('restaurantChanged', handleRestaurantChange);
    return () => window.removeEventListener('restaurantChanged', handleRestaurantChange);
  }, []);

  // ─── Firebase RTDB subscription for real-time table/order updates (replaces Pusher) ───
  const loadFloorsRef = useRef(null);
  useEffect(() => { loadFloorsRef.current = loadFloorsAndTables; });

  useEffect(() => {
    const restaurantId = selectedRestaurant?.id;
    if (!restaurantId) return;
    // Cloud mode needs Firebase; local-server (offline LAN) mode does not.
    if (!isLocalServerMode() && !database) return;

    let debounceTimer = null;

    console.log(`📡 Tables: Subscribed to Firebase RTDB events/${restaurantId}/orders & tables`);

    const debouncedRefresh = () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => loadFloorsRef.current?.(restaurantId, true), 1000);
    };

    const handleOrderEvent = (data) => {
      if (!data) return;
      // The age guard exists only to absorb RTDB reconnect-replay floods. The LAN socket has no
      // such flood, and offline terminals have no NTP so their clock can skew minutes — which would
      // falsely drop every live event. So skip the guard in local-server mode. In cloud mode, still
      // reconcile via a refetch instead of silently dropping.
      const eventAge = data.ts ? Date.now() - data.ts : 0;
      if (!isLocalServerMode() && eventAge > 2 * 60 * 1000) {
        console.log(`📡 Tables: Stale order event (${Math.round(eventAge / 1000)}s old) — reconciling`);
        debouncedRefresh();
        return;
      }
      const orderEvents = ['order-created', 'order-updated', 'order-status-updated', 'order-completed', 'order-deleted'];
      if (orderEvents.includes(data.type)) {
        console.log(`📡 Tables: Received '${data.type}'`, data);
        // Event-sourced occupancy — mirror the dashboard so a QR / customer-mobile (or
        // dashboard) order marks its table OCCUPIED + shows the running total INSTANTLY,
        // instead of waiting on the (laggy) refetch. Occupying an order doesn't emit a
        // table-status event, so apply it straight from the order payload. Only for a
        // NON-terminal order that carries a table; freeing is handled by the release
        // table-status-updated event. debouncedRefresh() below still reconciles the truth.
        const tname = (data.tableNumber != null ? String(data.tableNumber) : '').trim();
        // 'awaiting_approval' = a customer QR order not accepted yet (QR order approval): the table
        // stays free until staff approve it (the approved order then occupies it as usual).
        const terminal = ['completed', 'cancelled', 'deleted', 'awaiting_approval', 'pending_payment'].includes(String(data.status || '').toLowerCase());
        if (tname && !terminal && (data.type === 'order-created' || data.type === 'order-updated' || data.type === 'order-status-updated')) {
          const oid = data.id ?? data.orderId ?? null;
          const total = data.totalAmount != null ? data.totalAmount : (data.finalAmount != null ? data.finalAmount : null);
          setFloors(prev => prev.map(floor => ({
            ...floor,
            tables: (floor.tables || []).map(t => {
              const matchById = !!(data.tableId && t.id === data.tableId);
              const matchByName = !!(t.name && String(t.name).trim().toLowerCase() === tname.toLowerCase());
              return (matchById || matchByName)
                ? { ...t, status: 'occupied',
                    currentOrderId: oid ?? t.currentOrderId,
                    currentOrderTotal: total != null ? total : t.currentOrderTotal,
                    lastOrderTime: new Date().toISOString() }
                : t;
            }),
          })));
          // Guard the optimistic apply so the follow-up refetch (getFloors) can't revert it (12s TTL).
          const ov = { status: 'occupied', lastOrderTime: new Date().toISOString(), expiresAt: Date.now() + 12000 };
          if (oid != null) ov.currentOrderId = oid;
          if (total != null) ov.currentOrderTotal = total;
          optimisticTableOverridesRef.current[data.tableId ? String(data.tableId) : tname] = ov;
        }
        debouncedRefresh();
        setPusherRefreshSignal(prev => prev + 1);
      }
    };

    const handleTableEvent = (data) => {
      if (!data) return;
      // See handleOrderEvent: skip the reconnect-flood age guard in local-server mode (LAN has no
      // replay flood + clock skew would falsely drop live table updates); reconcile in cloud mode.
      const eventAge = data.ts ? Date.now() - data.ts : 0;
      if (!isLocalServerMode() && eventAge > 2 * 60 * 1000) {
        console.log(`📡 Tables: Stale table event (${Math.round(eventAge / 1000)}s old) — reconciling`);
        debouncedRefresh();
        return;
      }
      // Event-sourced update (how POS systems stay live): the event carries the exact
      // change { tableId, status, orderId }, so apply it straight to the card — instant,
      // no refetch, no HTTP cache in the way. Works identically on every terminal.
      if (data.type === 'table-status-updated' && data.tableId && data.status) {
        console.log(`📡 Tables: table-status-updated`, data);
        setFloors(prev => prev.map(floor => ({
          ...floor,
          tables: (floor.tables || []).map(t =>
            t.id === data.tableId
              ? { ...t, status: data.status,
                  currentOrderId: data.orderId ?? (data.status === 'available' ? null : t.currentOrderId) }
              : t
          ),
        })));
        // Guard this authoritative change too — and supersede any lingering occupy override
        // for this table (keyed by id, which applyTableOverrides checks before name), so a
        // freed table can't be re-occupied by a stale refetch.
        {
          const tov = { status: data.status, lastOrderTime: new Date().toISOString(), expiresAt: Date.now() + 12000 };
          if (data.status === 'available') tov.currentOrderId = null;
          else if (data.orderId != null) tov.currentOrderId = data.orderId;
          optimisticTableOverridesRef.current[String(data.tableId)] = tov;
        }
        setPusherRefreshSignal(prev => prev + 1);
        return;
      }
      // Bulk change (reset all) — no per-table payload, so reconcile once (fresh: no-store).
      if (data.type === 'tables-reset') {
        console.log(`📡 Tables: tables-reset`, data);
        // Bulk free — drop any per-table optimistic overrides so the reconcile shows the
        // real (reset) state instead of re-applying a just-occupied override.
        optimisticTableOverridesRef.current = {};
        debouncedRefresh();
        setPusherRefreshSignal(prev => prev + 1);
      }
    };

    const unsubOrders = subscribeRestaurantEvents(restaurantId, 'orders', handleOrderEvent);
    const unsubTables = subscribeRestaurantEvents(restaurantId, 'tables', handleTableEvent);

    // Periodic refresh fallback: if Firebase silently disconnects, tables still refresh
    const periodicRefreshInterval = setInterval(() => {
      if (restaurantId) loadFloorsRef.current?.(restaurantId, true);
    }, 10 * 60 * 1000); // every 10 minutes

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      clearInterval(periodicRefreshInterval);
      console.log(`📡 Tables: Unsubscribing from Firebase RTDB`);
      unsubOrders();
      unsubTables();
    };
  }, [selectedRestaurant?.id]);

  // Load print settings
  useEffect(() => {
    if (!selectedRestaurant?.id) return;
    apiClient.getPrintSettings(selectedRestaurant.id).then(res => {
      if (res?.success) setPrintSettings(res.printSettings);
    }).catch(() => {});
  }, [selectedRestaurant?.id]);

  // Lazy-load billing modal data when modal opens
  useEffect(() => {
    if (!billingModalOpen || !selectedRestaurant?.id) return;
    if (!taxSettings) {
      apiClient.getTaxSettings(selectedRestaurant.id).then(res => {
        setTaxSettings(res?.taxSettings || res || null);
      }).catch(() => {});
    }
    if (!menuItems) {
      apiClient.getMenu(selectedRestaurant.id).then(res => {
        setMenuItems(res?.menuItems || res?.items || []);
      }).catch(() => {});
    }
  }, [billingModalOpen, selectedRestaurant?.id]);

  // Close print dropdown on outside click
  useEffect(() => {
    if (!printDropdownTable) return;
    const handler = () => setPrintDropdownTable(null);
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [printDropdownTable]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (activeDropdown && !event.target.closest('.table-dropdown')) setActiveDropdown(null);
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [activeDropdown]);

  // ── Data loading ───────────────────────────────────────
  const loadInitialData = useCallback(async (useCache = true) => {
    try {
      const userData = localStorage.getItem('user');
      const user = userData ? JSON.parse(userData) : null;
      const restaurantId = user?.restaurantId || localStorage.getItem('selectedRestaurantId');

      if (useCache && restaurantId) {
        const cachedData = getCachedTablesData(restaurantId);
        if (cachedData) {
          if (cachedData.floors) setFloors(applyTableOverrides(cachedData.floors));
          if (cachedData.selectedRestaurant) setSelectedRestaurant(cachedData.selectedRestaurant);
          setLoading(false);
          setBackgroundLoading(true);
        } else {
          setLoading(true);
        }
      } else {
        setLoading(true);
      }
      setError('');

      let restaurants = [];
      let restaurant = null;
      try {
        const restaurantsResponse = await apiClient.getRestaurants();
        restaurants = restaurantsResponse.restaurants || [];
      } catch (restErr) {
        console.warn('🔌 Restaurants API failed, using cached data:', restErr.message);
        const savedRestaurant = localStorage.getItem('selectedRestaurant');
        if (savedRestaurant) {
          const parsed = JSON.parse(savedRestaurant);
          restaurants = [parsed];
        }
      }
      if (user?.restaurantId && ['waiter', 'manager', 'employee', 'cashier'].includes(user.role)) {
        restaurant = restaurants.find(r => r.id === user.restaurantId);
        // Fallback for mobile WebView: if getRestaurants() returned empty but user has restaurantId,
        // fetch the single restaurant directly so the page doesn't show "No restaurant found"
        if (!restaurant && user.restaurantId) {
          try {
            const singleRes = await apiClient.getRestaurant(user.restaurantId);
            if (singleRes && (singleRes.id || singleRes.restaurant)) {
              restaurant = singleRes.restaurant || singleRes;
              if (!restaurant.id) restaurant.id = user.restaurantId;
            }
          } catch (fallbackErr) {
            console.warn('🔌 Single restaurant fetch also failed:', fallbackErr.message);
          }
        }
      } else if (restaurants.length > 0) {
        const savedRestaurantId = localStorage.getItem('selectedRestaurantId');
        restaurant = restaurants.find(r => r.id === savedRestaurantId) || restaurants[0];
      } else if (restaurantId) {
        // No restaurants returned and not a staff user — try direct fetch with restaurantId
        try {
          const singleRes = await apiClient.getRestaurant(restaurantId);
          if (singleRes && (singleRes.id || singleRes.restaurant)) {
            restaurant = singleRes.restaurant || singleRes;
            if (!restaurant.id) restaurant.id = restaurantId;
          }
        } catch (_) {}
      }

      if (restaurant) {
        setSelectedRestaurant(restaurant);
        if (useCache && getCachedTablesData(restaurant.id)) {
          loadFloorsAndTables(restaurant.id, false).then(() => setBackgroundLoading(false));
        } else {
          await loadFloorsAndTables(restaurant.id);
        }
      } else {
        setError('No restaurant found');
      }
    } catch (err) {
      console.error('Error loading initial data:', err);
      setError(err.message || 'Failed to load data');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadFloorsAndTables = async (restaurantId, forceRefresh = false) => {
    // Claim the latest sequence number for this load. If a newer load/optimistic update
    // supersedes us while our fetch is in flight, we discard this (now stale) response.
    const seq = ++loadSeqRef.current;
    const isStale = () => seq !== loadSeqRef.current;
    try {
      if (forceRefresh) localStorage.removeItem(`floors_${restaurantId}`);
      const floorsResponse = await apiClient.getFloors(restaurantId);
      let floorsData = [];
      if (floorsResponse.floors?.length > 0) {
        floorsData = floorsResponse.floors;
      } else {
        const tablesResponse = await apiClient.getTables(restaurantId);
        floorsData = [{ id: 'default', name: 'Main Floor', description: 'Main dining area', tables: tablesResponse.tables || [], restaurantId }];
      }
      // A newer load/reset already updated the UI — don't clobber it with our older data.
      if (isStale()) return;
      // Respect recent optimistic status overrides so a lagging getFloors can't revert a
      // just-applied occupancy/release (raw floorsData is still what we cache below).
      setFloors(applyTableOverrides(floorsData));
      const currentRestaurant = selectedRestaurant || { id: restaurantId };
      setCachedTablesData(restaurantId, { floors: floorsData, selectedRestaurant: currentRestaurant });
      // Persist to IndexedDB for offline
      setCachedData(`tables_${restaurantId}`, { floors: floorsData, selectedRestaurant: currentRestaurant }).catch(() => {});

      // ── Stale table auto-release ──
      // If posSettings.tableAutoReleaseHours is set (e.g., 12), auto-release tables
      // that have been occupied longer than the threshold AND have no active (pending/confirmed) order.
      // This avoids tables staying "occupied" for days when staff forgets to mark complete.
      const autoReleaseHours = posSettings?.tableAutoReleaseHours;
      if (autoReleaseHours && autoReleaseHours > 0) {
        const allTables = floorsData.flatMap(f => f.tables || []);
        const staleTables = allTables.filter(table => {
          if (table.status !== 'occupied') return false;
          if (!table.lastOrderTime) return false;
          const d = table.lastOrderTime?.toDate ? table.lastOrderTime.toDate()
            : table.lastOrderTime?._seconds ? new Date(table.lastOrderTime._seconds * 1000)
            : new Date(table.lastOrderTime);
          if (isNaN(d.getTime())) return false;
          const hoursElapsed = (Date.now() - d.getTime()) / (1000 * 60 * 60);
          return hoursElapsed > autoReleaseHours;
        });
        if (staleTables.length > 0) {
          console.log(`🪑 Auto-releasing ${staleTables.length} stale tables (occupied > ${autoReleaseHours}h)`);
          // Release each stale table in background (non-blocking)
          staleTables.forEach(table => {
            apiClient.updateTableStatus(table.id, 'available', null, restaurantId)
              .then(() => console.log(`🪑 Auto-released table "${table.name}"`))
              .catch(err => console.warn(`🪑 Failed to auto-release table "${table.name}":`, err.message));
          });
          // Optimistic local update — mark them available immediately
          setFloors(prev => prev.map(floor => ({
            ...floor,
            tables: (floor.tables || []).map(t =>
              staleTables.some(s => s.id === t.id)
                ? { ...t, status: 'available', currentOrderId: null, customerName: null, startTime: null }
                : t
            ),
          })));
        }
      }
    } catch (err) {
      console.warn('🔌 Floors API failed, trying IndexedDB:', err.message);
      try {
        const idbData = await Promise.race([
          getCachedData(`tables_${restaurantId}`),
          new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
        ]);
        // Never let the offline snapshot (which may be pre-reset/occupied) overwrite a
        // newer live update.
        if (isStale()) return;
        if (idbData?.floors) {
          setFloors(applyTableOverrides(idbData.floors));
        } else {
          setError('Failed to load tables');
        }
      } catch (idbErr) {
        setError('Failed to load tables');
      }
    }
  };

  // ── Reset all tables ──────────────────────────────────
  const handleResetAllTables = async () => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    const allTables = floors.flatMap(f => f.tables || []);
    const occupiedCount = allTables.filter(t => t.status === 'occupied').length;
    // Reset also tears down parties/splits (returns every table to its original form), so
    // it's worth running even when nothing is "occupied" but sub-tables exist.
    const hasSplitsOrParties = allTables.some(x => x.isPartyTable || x.isSubTable || x.isSplit || x.hasParties);
    if (occupiedCount === 0 && !hasSplitsOrParties) {
      showWarning(t('tables.allTablesAvailable'));
      return;
    }
    if (!window.confirm(t('tables.freeOccupiedConfirm', { count: occupiedCount }))) return;
    setActionLoading(true);
    try {
      await apiClient.resetAllTables(selectedRestaurant.id);
      // Invalidate any in-flight loadFloorsAndTables so a slow/older refresh can't re-apply
      // the pre-reset (occupied) snapshot over our optimistic update.
      loadSeqRef.current++;
      // Drop optimistic overrides too, so applyTableOverrides can't re-occupy a reset table.
      optimisticTableOverridesRef.current = {};
      setFloors(prev => prev.map(floor => ({
        ...floor,
        tables: floor.tables?.map(t =>
          (t.status === 'occupied' || t.status === 'serving' || t.currentOrderId)
            ? { ...t, status: 'available', currentOrderId: null } : t
        ),
      })));
      showSuccess(t('tables.tablesResetSuccess', { count: occupiedCount }));
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err.message || 'Failed to reset tables');
    } finally { setActionLoading(false); }
  };

  // ── CRUD operations ────────────────────────────────────
  const addFloor = async () => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    if (!newFloor.name.trim() || !selectedRestaurant) return;
    setActionLoading(true);
    try {
      const response = await apiClient.createFloor(selectedRestaurant.id, {
        name: newFloor.name.trim(), description: newFloor.description.trim() || null,
        section: newFloor.section?.trim() || null, areaChargeType: newFloor.areaChargeType || 'none',
        areaChargeValue: parseFloat(newFloor.areaChargeValue) || 0,
      });
      setFloors(prev => [...prev, { ...response.floor, tables: [] }]);
      setNewFloor({ name: '', description: '', section: '', areaChargeType: 'none', areaChargeValue: '' });
      setShowAddFloor(false);
      showSuccess(t('tables.floorAddedSuccess'));
    } catch (err) { showError(`Failed to add floor: ${err.message}`); }
    finally { setActionLoading(false); }
  };

  const editFloor = async () => {
    if (!editingFloor || !newFloor.name.trim() || !selectedRestaurant) return;
    setActionLoading(true);
    try {
      await apiClient.updateFloor(editingFloor.id, {
        name: newFloor.name.trim(), description: newFloor.description.trim() || null,
        section: newFloor.section?.trim() || null, areaChargeType: newFloor.areaChargeType || 'none',
        areaChargeValue: parseFloat(newFloor.areaChargeValue) || 0, restaurantId: selectedRestaurant.id
      });
      setFloors(prev => prev.map(f => f.id === editingFloor.id ? { ...f, name: newFloor.name.trim(), description: newFloor.description.trim() || null, areaChargeType: newFloor.areaChargeType || 'none', areaChargeValue: parseFloat(newFloor.areaChargeValue) || 0 } : f));
      setNewFloor({ name: '', description: '', section: '', areaChargeType: 'none', areaChargeValue: '' });
      setEditingFloor(null); setShowEditFloor(false);
      showSuccess(t('tables.floorUpdatedSuccess'));
    } catch (err) { showError(`Failed to edit floor: ${err.message}`); }
    finally { setActionLoading(false); }
  };

  const [deleteFloorConfirm, setDeleteFloorConfirm] = useState(null);
  const [deletingFloor, setDeletingFloor] = useState(false);

  const deleteFloor = async (floorId) => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    if (!selectedRestaurant?.id) {
      showError('No restaurant selected');
      return;
    }
    try {
      setDeletingFloor(true);
      await apiClient.deleteFloor(floorId, selectedRestaurant.id);
      setFloors(prev => prev.filter(f => f.id !== floorId));
      if (selectedFloorId === floorId) setSelectedFloorId('all');
      showSuccess(t('tables.floorDeletedSuccess'));
      setDeleteFloorConfirm(null);
    } catch (err) { showError(`Failed to delete floor: ${err.message}`); }
    finally { setDeletingFloor(false); }
  };

  const startEditFloor = (floor) => {
    setEditingFloor(floor);
    setNewFloor({ name: floor.name, description: floor.description || '', section: floor.section || '', areaChargeType: floor.areaChargeType || 'none', areaChargeValue: floor.areaChargeValue || '' });
    setFloorModalTab('details');
    setFloorOrderList(floors.map(f => ({ id: f.id, name: f.name })));
    setShowEditFloor(true);
  };

  const moveFloorOrder = (index, direction) => {
    const newOrder = [...floorOrderList];
    const swapIndex = index + direction;
    if (swapIndex < 0 || swapIndex >= newOrder.length) return;
    [newOrder[index], newOrder[swapIndex]] = [newOrder[swapIndex], newOrder[index]];
    setFloorOrderList(newOrder);
  };

  const saveFloorOrder = async () => {
    if (!selectedRestaurant?.id) return;
    setSavingFloorOrder(true);
    try {
      await apiClient.reorderFloors(selectedRestaurant.id, floorOrderList.map(f => f.id));
      // Reorder local floors state to match
      const orderMap = {};
      floorOrderList.forEach((f, i) => { orderMap[f.id] = i; });
      setFloors(prev => [...prev].sort((a, b) => (orderMap[a.id] ?? Infinity) - (orderMap[b.id] ?? Infinity)));
      showSuccess(t('tables.floorOrderUpdated'));
    } catch (err) { showError(`Failed to update floor order: ${err.message}`); }
    finally { setSavingFloorOrder(false); }
  };

  // ── Rearrange tables within a floor (drag-drop) — owner/admin/cashier, or "Tables → manage" ──
  const canRearrangeTables = ['owner', 'admin', 'cashier'].includes((userData.role || '').toLowerCase()) || canEditTableConfig;

  const openRearrange = () => {
    // Default to the currently-viewed floor, else the first floor.
    const fid = (selectedFloorId && selectedFloorId !== 'all') ? selectedFloorId : (floors[0]?.id || null);
    const floor = floors.find(f => f.id === fid) || floors[0];
    if (!floor) { showError('No floor available to rearrange.'); return; }
    setRearrangeFloorId(floor.id);
    setRearrangeList(sortTables(floor.tables || []).map(t => ({ id: t.id, name: t.name || t.number || 'Table' })));
    setDragIndex(null);
    setShowRearrange(true);
  };

  const pickRearrangeFloor = (fid) => {
    const floor = floors.find(f => f.id === fid);
    setRearrangeFloorId(fid);
    setRearrangeList(sortTables(floor?.tables || []).map(t => ({ id: t.id, name: t.name || t.number || 'Table' })));
    setDragIndex(null);
  };

  const handleRearrangeDrop = (targetIndex) => {
    setRearrangeList(prev => {
      if (dragIndex == null || dragIndex === targetIndex || dragIndex < 0 || dragIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(dragIndex, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setDragIndex(null);
  };

  const saveRearrange = async () => {
    if (!selectedRestaurant?.id || !rearrangeFloorId || rearrangeList.length === 0) return;
    setSavingRearrange(true);
    try {
      const ids = rearrangeList.map(t => t.id);
      await apiClient.reorderTables(selectedRestaurant.id, rearrangeFloorId, ids);
      // Reflect the new order locally so the grid updates immediately (order index per table).
      const orderMap = {};
      ids.forEach((id, i) => { orderMap[id] = i; });
      setFloors(prev => prev.map(f => f.id === rearrangeFloorId
        ? { ...f, tables: (f.tables || []).map(t => (orderMap[t.id] != null ? { ...t, order: orderMap[t.id] } : t)) }
        : f));
      showSuccess('Table order updated');
      setShowRearrange(false);
    } catch (err) { showError(`Failed to save table order: ${err.message}`); }
    finally { setSavingRearrange(false); }
  };

  const addTable = async () => {
    if (actionLockRef.current) return;
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    if (!newTable.name.trim() || !selectedFloorForTable || !selectedRestaurant) return;
    actionLockRef.current = true;
    setActionLoading(true);
    try {
      const selectedFloor = floors.find(f => f.id === selectedFloorForTable);
      if (!selectedFloor) { showError('Floor not found'); setActionLoading(false); actionLockRef.current = false; return; }
      const response = await apiClient.createTable(selectedRestaurant.id, {
        name: newTable.name.trim(), capacity: parseInt(newTable.capacity),
        type: newTable.type, floor: selectedFloor.name, status: 'available'
      });
      setFloors(prev => prev.map(f => f.id === selectedFloorForTable ? { ...f, tables: [...(f.tables || []), response.table] } : f));
      setNewTable({ name: '', capacity: 4, type: 'regular', floorId: null });
      setSelectedFloorForTable(null); setShowAddModal(false);
      showSuccess(t('tables.tableAddedSuccess'));
    } catch (err) { showError(`Failed to add table: ${err.message}`); }
    finally { setActionLoading(false); actionLockRef.current = false; }
  };

  const bulkAddTables = async () => {
    if (actionLockRef.current) return;
    if (!bulkTableData.fromNumber || !bulkTableData.toNumber || !selectedFloorForTable || !selectedRestaurant) {
      showError(t('tables.fillAllFields')); return;
    }
    const from = parseInt(bulkTableData.fromNumber), to = parseInt(bulkTableData.toNumber);
    if (isNaN(from) || isNaN(to)) { showError(t('tables.fromToMustBeNumbers')); return; }
    if (from > to) { showError(t('tables.fromMustBeLessThanTo')); return; }
    if (to - from > 100) { showError(t('tables.maxTablesAtOnce')); return; }
    actionLockRef.current = true;
    setActionLoading(true);
    try {
      const selectedFloor = floors.find(f => f.id === selectedFloorForTable);
      if (!selectedFloor) { showError('Floor not found'); setActionLoading(false); return; }
      const response = await apiClient.bulkCreateTables(selectedRestaurant.id, {
        floor: selectedFloor.name, fromNumber: from, toNumber: to, capacity: parseInt(bulkTableData.capacity)
      });
      if (response.tables?.length > 0) {
        setFloors(prev => prev.map(f => f.id === selectedFloorForTable ? { ...f, tables: [...(f.tables || []), ...response.tables] } : f));
      }
      setBulkTableData({ fromNumber: '', toNumber: '', capacity: 4, floorId: null });
      setSelectedFloorForTable(null); setShowAddModal(false);
      showSuccess(t('tables.createdTablesSuccess', { created: response.created }) + (response.skipped > 0 ? ' ' + t('tables.skippedTables', { skipped: response.skipped }) : ''));
    } catch (err) { showError(`Failed: ${err.message}`); }
    finally { setActionLoading(false); actionLockRef.current = false; }
  };

  const updateTableStatus = async (tableId, newStatus, additionalData = {}) => {
    // Optimistic: update UI immediately before API call
    const prevFloors = floors;
    setFloors(prev => prev.map(floor => ({
      ...floor,
      tables: (floor.tables || []).map(table => {
        if (table.id === tableId) {
          const updated = { ...table, status: newStatus, ...additionalData };
          if (newStatus === 'available') { updated.customerName = null; updated.startTime = null; updated.reservationTime = null; updated.currentOrderId = null; }
          return updated;
        }
        return table;
      })
    })));
    setTableStatusesForDate(prev => ({ ...prev, [tableId]: newStatus }));
    setActiveDropdown(null);

    try {
      await apiClient.updateTableStatus(tableId, newStatus, additionalData.orderId, selectedRestaurant?.id);
    } catch (err) {
      // Revert on error
      setFloors(prevFloors);
      showError(`Failed: ${err.message}`);
    }
  };

  // Open the styled confirmation modal (replaces the native window.confirm).
  const deleteTable = (tableId) => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    if (!canEditTableConfig) { showError('You do not have permission to manage tables. Ask the owner to grant table management access.'); return; }
    const table = floors.flatMap(f => f.tables || []).find(t => t.id === tableId);
    setDeleteTableConfirm({ tableId, name: table?.name || '' });
    setActiveDropdown(null);
  };
  const confirmDeleteTable = async () => {
    if (!deleteTableConfirm) return;
    setTableCfgSaving(true);
    try {
      await apiClient.deleteTable(deleteTableConfirm.tableId, selectedRestaurant?.id);
      setFloors(prev => prev.map(f => ({ ...f, tables: (f.tables || []).filter(t => t.id !== deleteTableConfirm.tableId) })));
      setDeleteTableConfirm(null);
    } catch (err) { showError(`Failed: ${err.message}`); }
    finally { setTableCfgSaving(false); }
  };

  // Load turn-time / covers analytics for the current view date.
  const openTurnTimes = async () => {
    setShowTurnTimes(true);
    if (!selectedRestaurant?.id) return;
    setTurnTimeLoading(true);
    setTurnTimeError(null);
    try {
      const dateStr = (selectedDate instanceof Date ? selectedDate : new Date(selectedDate)).toISOString().split('T')[0];
      const data = await apiClient.getTableAnalytics(selectedRestaurant.id, { date: dateStr });
      setTurnTimeData(data);
    } catch (err) {
      setTurnTimeError(err?.message || 'Failed to load turn-time analytics');
    } finally {
      setTurnTimeLoading(false);
    }
  };

  // ── Merge tables ──────────────────────────────────────
  const openMergeModal = () => {
    if (!canEditTableConfig) { showError('You do not have permission to manage tables. Ask the owner to grant table management access.'); return; }
    setMergeSelection([]);
    setShowMergeModal(true);
    setActiveDropdown(null);
  };
  const toggleMergeSelect = (tableId) => {
    setMergeSelection(prev => prev.includes(tableId) ? prev.filter(id => id !== tableId) : [...prev, tableId]);
  };
  const confirmMerge = async () => {
    if (mergeSelection.length < 2) { showError('Select at least two tables to merge.'); return; }
    if (!selectedRestaurant?.id) return;
    setMergeSaving(true);
    try {
      // First selected table is the primary (holds the combined order/bill).
      const [primaryTableId, ...rest] = mergeSelection;
      await apiClient.mergeTables(selectedRestaurant.id, primaryTableId, mergeSelection);
      setShowMergeModal(false);
      setMergeSelection([]);
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to merge tables');
    } finally {
      setMergeSaving(false);
    }
  };
  const confirmUnmerge = async () => {
    if (!unmergeConfirm || !selectedRestaurant?.id) return;
    setMergeSaving(true);
    try {
      await apiClient.unmergeTables(selectedRestaurant.id, unmergeConfirm.primaryTableId);
      setUnmergeConfirm(null);
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to un-merge tables');
    } finally {
      setMergeSaving(false);
    }
  };

  // ── Split a table into sub-tables (7 → 7A/7B/7C) ──────────
  const openSplitTable = (table) => {
    setSplitModalTable(table);
    setSplitCount(3);
    setActiveDropdown(null);
  };
  const confirmSplit = async () => {
    if (!splitModalTable || !selectedRestaurant?.id) return;
    setSplitSaving(true);
    try {
      await apiClient.splitTable(selectedRestaurant.id, splitModalTable.id, splitCount);
      setSplitModalTable(null);
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to split table');
    } finally {
      setSplitSaving(false);
    }
  };
  const confirmUnsplit = async () => {
    if (!unsplitConfirm || !selectedRestaurant?.id) return;
    setSplitSaving(true);
    try {
      await apiClient.unsplitTable(selectedRestaurant.id, unsplitConfirm.tableId);
      setUnsplitConfirm(null);
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to un-split table');
    } finally {
      setSplitSaving(false);
    }
  };

  // ── Dynamic parties (Path A): add a new party (sibling check) on a live table ──
  // No pre-splitting on the floor. During service the waiter taps "+ New Party" on an
  // occupied/available table; the backend creates the next sibling (Party B, C, …) and we
  // jump straight into Take Order for it. Base table stays Party A and bills independently.
  const [addingPartyFor, setAddingPartyFor] = useState(null);
  // Clean centered "table options" modal (replaces the cramped inline card dropdown).
  const [actionsSheetTable, setActionsSheetTable] = useState(null);
  const [checksSheetTable, setChecksSheetTable] = useState(null);
  const handleAddParty = async (table) => {
    if (!table || !selectedRestaurant?.id || addingPartyFor) return;
    setActiveDropdown(null);
    setAddingPartyFor(table.id);
    try {
      const res = await apiClient.addTableParty(selectedRestaurant.id, table.id);
      await loadFloorsAndTables(selectedRestaurant.id, true);
      const party = res?.party || res?.table;
      if (party?.id) handleTableAction('take-order', party);
    } catch (err) {
      showError(err?.message || 'Failed to add party');
    } finally {
      setAddingPartyFor(null);
    }
  };

  // ── Assign server to a table ──────────────────────────
  const openAssignServer = (table) => {
    setAssignMode('assign');
    setAssignServerTable(table);
    setActiveDropdown(null);
  };
  // Transfer the running order (and the table) to another server — Staff Access "transfer check".
  const openTransfer = (table) => {
    setAssignMode('transfer');
    setAssignServerTable(table);
    setActiveDropdown(null);
  };
  const assignServer = async (waiter) => {
    if (!assignServerTable || !selectedRestaurant?.id) return;
    setAssignSaving(true);
    if (assignMode === 'transfer') {
      try {
        if (!waiter?.id || !assignServerTable.currentOrderId) throw new Error('Choose who to transfer to.');
        await apiClient.transferOrder(assignServerTable.currentOrderId, waiter.id);
        showSuccess(`Transferred to ${waiter.name}`);
        setAssignServerTable(null);
        await loadFloorsAndTables(selectedRestaurant.id, true);
      } catch (err) {
        showError(err?.message || 'Failed to transfer');
      } finally {
        setAssignSaving(false);
      }
      return;
    }
    try {
      await apiClient.assignTableServer(assignServerTable.id, {
        restaurantId: selectedRestaurant.id,
        waiterId: waiter?.id || null,
        waiterName: waiter?.name || null,
      });
      setAssignServerTable(null);
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to assign server');
    } finally {
      setAssignSaving(false);
    }
  };

  // Persist a floor's drag-and-drop layout.
  const saveFloorLayout = async (floorId, layoutTables) => {
    if (!selectedRestaurant?.id) return;
    try {
      await apiClient.saveFloorLayout(selectedRestaurant.id, floorId, layoutTables);
      showSuccess('Floor layout saved');
      await loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to save layout');
      throw err;
    }
  };

  // ── Walk-in waitlist ──────────────────────────────────
  const addWaitlistEntry = async () => {
    if (!waitlistForm.name.trim()) { showError('Enter the guest name.'); return; }
    if (!selectedRestaurant?.id) return;
    setWaitlistSaving(true);
    try {
      await apiClient.addWaitlist(selectedRestaurant.id, {
        name: waitlistForm.name.trim(),
        phone: waitlistForm.phone.trim() || null,
        partySize: Number(waitlistForm.partySize) || 1,
        quotedWait: waitlistForm.quotedWait !== '' ? Number(waitlistForm.quotedWait) : null,
      });
      setWaitlistForm({ name: '', phone: '', partySize: 2, quotedWait: '' });
      await loadWaitlist();
    } catch (err) {
      showError(err?.message || 'Failed to add to waitlist');
    } finally {
      setWaitlistSaving(false);
    }
  };
  const notifyWaitlistEntry = async (entry) => {
    if (!selectedRestaurant?.id) return;
    setWaitlistSaving(true);
    try {
      await apiClient.notifyWaitlist(selectedRestaurant.id, entry.id);
      showSuccess(`Notified ${entry.name} 🎉`);
      await loadWaitlist();
    } catch (err) {
      showError(err?.message || 'Failed to notify guest');
    } finally {
      setWaitlistSaving(false);
    }
  };
  const setWaitlistStatus = async (entry, status) => {
    if (!selectedRestaurant?.id) return;
    setWaitlistSaving(true);
    try {
      await apiClient.updateWaitlist(selectedRestaurant.id, entry.id, { status });
      await loadWaitlist();
    } catch (err) {
      showError(err?.message || 'Failed to update waitlist');
    } finally {
      setWaitlistSaving(false);
    }
  };

  // Edit a table's name / seats (requires the tables.manage capability).
  const openEditTable = (table) => {
    if (!canEditTableConfig) { showError('You do not have permission to manage tables. Ask the owner to grant table management access.'); return; }
    // Only a FREE table can be edited — never rename/resize a table that is occupied,
    // reserved, or has an active order (would confuse a running bill/KOT).
    const status = (table.status || 'available').toLowerCase();
    if (status !== 'available' || table.currentOrderId) {
      showError('You can only edit a table when it is free (not occupied or reserved).');
      return;
    }
    setEditTableModal({ id: table.id, name: table.name || '', capacity: table.capacity || 4, displayNo: table.displayNo || '', origDisplayNo: table.displayNo || '' });
    setActiveDropdown(null);
  };
  const saveTableEdit = async () => {
    if (!editTableModal || !String(editTableModal.name).trim()) { showError('Table name is required'); return; }
    setTableCfgSaving(true);
    try {
      const name = String(editTableModal.name).trim();
      const capacity = Math.max(1, parseInt(editTableModal.capacity) || 1);
      // Display no. is sent only when changed, so a plain name/seat edit stays exactly as before.
      const displayNo = String(editTableModal.displayNo || '').trim().slice(0, 10);
      const noChanged = displayNo !== String(editTableModal.origDisplayNo || '').trim();
      await apiClient.updateTable(editTableModal.id, { name, capacity, ...(noChanged ? { displayNo } : {}) }, selectedRestaurant?.id);
      setFloors(prev => prev.map(f => ({ ...f, tables: (f.tables || []).map(t => t.id === editTableModal.id ? { ...t, name, capacity, ...(noChanged ? { displayNo: displayNo || null } : {}) } : t) })));
      setEditTableModal(null);
    } catch (err) { showError(`Failed: ${err.message}`); }
    finally { setTableCfgSaving(false); }
  };

  const createBooking = async () => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    if (!bookingData.customerName.trim() || !selectedRestaurant) return;
    // #19 — one or more tables (seeded with the clicked table).
    const ids = (reserveTableIds && reserveTableIds.length) ? reserveTableIds : (selectedTable ? [selectedTable.id] : []);
    if (!ids.length) { showError('Select at least one table for the reservation.'); return; }
    setBookingSubmitting(true);
    try {
      const tablesPayload = ids.map(id => {
        const tb = allTables.find(x => x.id === id) || {};
        return { id, name: tb.name || tb.number || id };
      });
      // End time is auto-derived from the restaurant's turn time (default 90 min) so the cashier
      // never has to enter it — overlap detection (#18) still gets a real window.
      const turnMins = Number(posSettings?.defaultTurnTimeMinutes) || 90;
      const deriveEnd = (start) => {
        const m = /^(\d{1,2}):(\d{2})/.exec(start || '');
        if (!m) return null;
        const total = (parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + turnMins) % (24 * 60);
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
      };
      await apiClient.createBooking(selectedRestaurant.id, {
        type: 'table',                       // first-class table reservation (was the routing bug)
        tableIds: ids,
        tables: tablesPayload,
        customer: {
          name: bookingData.customerName.trim(),
          phone: bookingData.customerPhone.trim() || null,
        },
        eventDate: bookingData.bookingDate,
        eventTime: bookingData.bookingTime || null,
        eventEndTime: bookingData.bookingEndTime || deriveEnd(bookingData.bookingTime),   // #18 needs end time to detect overlap
        guestCount: parseInt(bookingData.partySize) || 0,
        specialInstructions: bookingData.notes.trim() || null,
      });
      // Only flip live table status if the booking is for today.
      const todayStr = new Date().toISOString().split('T')[0];
      if (bookingData.bookingDate === todayStr) {
        for (const id of ids) {
          await updateTableStatus(id, 'reserved', {
            customerName: bookingData.customerName, reservationTime: bookingData.bookingTime
          });
        }
      }
      setBookingData({ customerName: '', customerPhone: '', partySize: 2, bookingDate: '', bookingTime: '', bookingEndTime: '', mealType: 'lunch', notes: '' });
      setReserveTableIds([]);
      setShowBookingForm(false); setSelectedTable(null); setBookingFromHeader(false); setBookingStep(1);
      fetchBookingsForDate(selectedDate);
      if (bookingData.bookingDate !== selectedDate) fetchBookingsForDate(bookingData.bookingDate);
      showSuccess(t('tables.bookingConfirmed'));
    } catch (err) {
      // #18 — overlap is a 409 with a clear message; surface it so the cashier picks another slot.
      showError(err?.message || 'Failed to create the reservation.');
    } finally { setBookingSubmitting(false); }
  };

  // #1b — merge the selected occupied tables' orders into ONE bill (first selected = primary).
  const handleMergeBills = async () => {
    if (!isOnline) { showError('You are offline. Go online to merge bills.'); return; }
    const chosen = allTables.filter(t => selectedBillTableIds.includes(t.id) && t.currentOrderId);
    if (chosen.length < 2) { showError('Select at least two occupied tables to merge.'); return; }
    const orderIds = chosen.map(t => t.currentOrderId);
    setMergingBills(true);
    try {
      await apiClient.mergeOrders(selectedRestaurant.id, orderIds[0], orderIds.slice(1));
      showSuccess(`Merged ${chosen.length} bills into one on Table ${chosen[0].name || chosen[0].number}.`);
      setShowMergeBillsModal(false); setSelectedBillTableIds([]);
      loadFloorsAndTables(selectedRestaurant.id, true);
    } catch (err) {
      showError(err?.message || 'Failed to merge bills.');
    } finally { setMergingBills(false); }
  };

  // ── Print Functions ─────────────────────────────────────────
  const handlePrintBill = async (table) => {
    setPrintDropdownTable(null);
    if (!table.currentOrderId || !selectedRestaurant?.id) return;
    const tableId = table.id || table.currentOrderId;
    setPrintingTables(prev => ({ ...prev, [tableId]: true }));

    try {
      const response = await apiClient.getOrderById(table.currentOrderId);
      if (!response.orders || response.orders.length === 0) {
        setPrintingTables(prev => ({ ...prev, [tableId]: false }));
        return;
      }
      const order = response.orders[0];
      const restaurantName = selectedRestaurant?.name || 'Restaurant';

      // Existing non-fiscal print, kept as `plainPrint` so the shared KRA-aware hook can wrap it:
      // a Kenya eTIMS store fiscalises a COMPLETED bill + prints the fiscal receipt (asking
      // "Send to KRA?" if configured); a pre-bill / non-Kenya / eTIMS-off prints as before.
      const plainPrint = async () => {
      if (supportsNativeAutoPrint()) {
        const q = quickBillSummary(order);
        const { items, subtotal, total } = q;
        const currencySymbol = getCurrencySymbol();

        const itemsHtml = items.map(item =>
          `<tr><td style="text-align:left;">${(item.name || '').replace(/</g, '&lt;')}</td><td style="text-align:center;">${item.quantity || 1}</td><td style="text-align:right;">${currencySymbol}${q.lineTotal(item).toFixed(2)}</td></tr>`
        ).join('');

        const _tpIdLines = [];
        if (selectedRestaurant?.legalBusinessName && selectedRestaurant.legalBusinessName !== restaurantName) _tpIdLines.push(selectedRestaurant.legalBusinessName.replace(/</g, '&lt;'));
        if (selectedRestaurant?.address) _tpIdLines.push(selectedRestaurant.address.replace(/</g, '&lt;'));
        if (selectedRestaurant?.phone) _tpIdLines.push('Tel: ' + selectedRestaurant.phone);
        if (selectedRestaurant?.showGstOnInvoice && selectedRestaurant?.gstin) _tpIdLines.push('GSTIN: ' + selectedRestaurant.gstin);
        if (selectedRestaurant?.showFssaiOnInvoice && selectedRestaurant?.fssai) _tpIdLines.push('FSSAI: ' + selectedRestaurant.fssai);
        if (selectedRestaurant?.showTaxIdOnInvoice && selectedRestaurant?.vatNumber) {
          const _taxPrefix = selectedRestaurant?.countryCode === 'AE' || selectedRestaurant?.countryCode === 'SA' ? 'TRN' : selectedRestaurant?.currencySettings?.taxLabel || 'Tax ID';
          _tpIdLines.push(_taxPrefix + ': ' + selectedRestaurant.vatNumber);
        }
        if (selectedRestaurant?.showTaxIdOnInvoice && selectedRestaurant?.taxId) {
          const _taxPrefix2 = selectedRestaurant?.countryCode === 'AU' ? 'ABN' : selectedRestaurant?.currencySettings?.taxLabel || 'Tax ID';
          _tpIdLines.push(_taxPrefix2 + ': ' + selectedRestaurant.taxId);
        }
        if (selectedRestaurant?.showTaxIdOnInvoice && selectedRestaurant?.businessRegistrationNumber) _tpIdLines.push('Reg#: ' + selectedRestaurant.businessRegistrationNumber);
        const _tpIdHtml = _tpIdLines.map(l => `<div style="font-size:11px;">${l}</div>`).join('');
        const _tpHeaderHtml = getBillHeaderHTML(restaurantName.replace(/</g, '&lt;'), _tpIdHtml, printSettings?.receiptLogo || null, '--- BILL ---');

        const billContent = `<!DOCTYPE html><html><head><title>Bill</title><style>${getBillPrintCSS(printSettings?.billFontScale || printSettings?.billFontSize, printSettings?.billFontFamily, printSettings?.printerWidth, printSettings)}</style></head><body>${_tpHeaderHtml}<div class="divider">--------------------------------</div><div class="bill-info"><div>Bill #${billNumberLabel(order)}</div><div>Table: ${order.tableNumber || table?.name || '-'}</div></div><div class="divider">--------------------------------</div><table class="items-table"><tr><th style="text-align:left;width:55%;">Item</th><th style="text-align:center;width:15%;">Qty</th><th style="text-align:right;width:30%;">Amt</th></tr>${itemsHtml}</table><div class="divider">--------------------------------</div><div class="total-section"><div class="total-row"><span>Subtotal</span><span>${currencySymbol}${subtotal.toFixed(2)}</span></div>${quickBillRowsHtml(q, currencySymbol)}<div class="total-row" style="font-weight:bold;font-size:16px;"><span>TOTAL</span><span>${currencySymbol}${total.toFixed(2)}</span></div>${buildInclusiveTaxNote({ ...order, currencySymbol }, printSettings)}</div><div class="divider">================================</div><div class="bill-footer">Thank you!</div></body></html>`;

        await printDocument({ html: billContent, type: 'bill', printSettings: printSettings || {} });
      } else {
        openManualPrintWindow(order, table);
      }
      };
      await printBillKra({ restaurantId: selectedRestaurant.id, order, restaurant: selectedRestaurant, printSettings, plainPrint });
    } catch (error) {
      console.error('Error printing bill:', error);
    } finally {
      setTimeout(() => setPrintingTables(prev => ({ ...prev, [tableId]: false })), 1000);
    }
  };

  // Pre-bill: reuse the SAME shared renderer as Order History / the dashboard
  // (generateBillHTML), which draws the "*** PRE-BILL ***" banner when isPreBill is set.
  // No bill markup is re-implemented here — we only build the invoice and call the shared fn.
  const buildInvoiceForBill = (order) => {
    const currencySymbol = getCurrencySymbol();
    const items = order.items || [];
    // Subtotal = before discount (order.subtotal). totalAmount is AFTER the discount, so a pre-bill with an
    // offer printed the discounted amount as the subtotal too (Subtotal 1299, Offer -76, Total 1299).
    const subtotal = order.subtotal || order.totalAmount || items.reduce((sum, item) => sum + ((item.price || 0) * (item.quantity || 1)), 0);
    return {
      ...order,
      currencySymbol,
      subtotal,
      grandTotal: order.finalAmount || order.grandTotal || subtotal,
      restaurantName: selectedRestaurant?.name || 'Restaurant',
      restaurantLegalName: selectedRestaurant?.legalBusinessName,
      restaurantAddress: printSettings?.receiptAddress || selectedRestaurant?.address,
      restaurantPhone: printSettings?.receiptPhone || selectedRestaurant?.phone,
      gstin: selectedRestaurant?.gstin,
      fssai: selectedRestaurant?.fssai,
      vatNumber: selectedRestaurant?.vatNumber,
      taxId: selectedRestaurant?.taxId,
      businessRegistrationNumber: selectedRestaurant?.businessRegistrationNumber,
      showGstOnInvoice: selectedRestaurant?.showGstOnInvoice,
      showFssaiOnInvoice: selectedRestaurant?.showFssaiOnInvoice,
      showTaxIdOnInvoice: selectedRestaurant?.showTaxIdOnInvoice,
      countryCode: selectedRestaurant?.countryCode,
      taxLabel: selectedRestaurant?.currencySettings?.taxLabel || '',
      customerName: order.customerDisplay?.name || order.customerInfo?.name || order.customerName,
      customerTin: order.customerTin || null,
      paymentReference: order.paymentReference || null, // M-Pesa transaction code → printed on the bill
    };
  };

  const handlePrintPreBill = async (table) => {
    setPrintDropdownTable(null);
    if (!table.currentOrderId || !selectedRestaurant?.id) return;
    const tableId = table.id || table.currentOrderId;
    setPrintingTables(prev => ({ ...prev, [tableId]: true }));
    try {
      const response = await apiClient.getOrderById(table.currentOrderId);
      const order = response.orders?.[0];
      if (!order) { setPrintingTables(prev => ({ ...prev, [tableId]: false })); return; }
      const invoice = buildInvoiceForBill(order);
      invoice.isPreBill = true;
      const billContent = generateBillHTML(invoice, printSettings || {});
      if (supportsNativeAutoPrint()) {
        await printDocument({ html: billContent, type: 'bill', printSettings: printSettings || {} });
      } else {
        const win = window.open('', '_blank', 'width=400,height=600');
        if (win) { win.document.write(billContent); win.document.close(); win.focus(); setTimeout(() => win.print(), 400); }
      }
    } catch (error) {
      console.error('Error printing pre-bill:', error);
    } finally {
      setTimeout(() => setPrintingTables(prev => ({ ...prev, [tableId]: false })), 1000);
    }
  };

  const handlePrintKOT = async (table) => {
    setPrintDropdownTable(null);
    if (!table.currentOrderId || !selectedRestaurant?.id) return;
    const tableId = table.id || table.currentOrderId;
    setPrintingTables(prev => ({ ...prev, [tableId]: true }));

    try {
      const response = await apiClient.getOrderById(table.currentOrderId);
      if (!response.orders || response.orders.length === 0) {
        setPrintingTables(prev => ({ ...prev, [tableId]: false }));
        return;
      }
      const order = response.orders[0];

      // Multi-station (Electron): route each category's items to its station printer, same as the
      // dashboard billing KOT. Returns handled:false for single-printer/non-Electron → falls through
      // to the combined single-printer print below (existing behaviour, unchanged).
      const routed = await printKOTByStations({
        restaurantId: selectedRestaurant.id,
        orderId: order.id,
        order,
        restaurantName: selectedRestaurant?.name || '',
        categories: selectedRestaurant?.categories || [],
        printSettings: printSettings || {},
        posSettings,
        t,
        currencySymbol: getCurrencySymbol(),
      });
      if (routed?.handled) {
        setTimeout(() => setPrintingTables(prev => ({ ...prev, [tableId]: false })), 1000);
        return;
      }

      const items = order.items || [];
      const restaurantName = selectedRestaurant?.name || 'Restaurant';
      // Reprint of an existing order → the KOT keeps the order's original time.
      const kotOrigTime = toPrintDate(order.createdAt) || new Date();
      const formattedTime = fmtTime(kotOrigTime, 'en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }); // restaurant's timezone
      const formattedDate = fmtDate(kotOrigTime, 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    const kotReprintNote = `<div style="text-align:center;font-size:10px;margin-top:4px;">*** REPRINT *** ${fmtDate(new Date(), 'en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} ${fmtTime(new Date(), 'en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}</div>`;
      const totalItems = items.reduce((sum, i) => sum + (i.quantity || 1), 0);

      const kotHtml = `<!DOCTYPE html><html><head><title>KOT</title><style>${getBillPrintCSS(printSettings?.kotFontScale || printSettings?.billFontScale || printSettings?.billFontSize, printSettings?.billFontFamily, printSettings?.printerWidth, printSettings)}</style></head><body><div style="text-align:center;font-weight:bold;font-size:16px;">${restaurantName.replace(/</g, '&lt;')}</div><div style="text-align:center;font-weight:bold;margin:6px 0;">--- KITCHEN ORDER ---</div><div class="divider">--------------------------------</div><div class="bill-info"><div>Order# ${orderDisplayNumber(order)}</div>${order.tableNumber ? `<div>Table: ${order.tableNumber}${order.floorName ? ` · ${order.floorName}` : ''}</div>` : ''}${order.roomNumber ? `<div>Room: ${order.roomNumber}</div>` : ''}<div>Time: ${formattedTime}</div><div>Date: ${formattedDate}</div>${order.customerDisplay?.name || order.customerInfo?.name ? `<div>Customer: ${(order.customerDisplay?.name || order.customerInfo?.name).replace(/</g, '&lt;')}</div>` : ''}</div><div class="divider">--------------------------------</div><div style="font-weight:bold;margin-bottom:4px;">QTY &nbsp; ITEM</div><div class="divider">--------------------------------</div>${items.map(i => `<div style="margin:4px 0;"><span style="font-weight:bold;">${i.quantity || 1}x</span> ${(i.name || '').replace(/</g, '&lt;')}${i.selectedVariant?.name ? `<div style="padding-left:20px;font-size:11px;color:#666;">[${i.selectedVariant.name}]</div>` : ''}${(i.selectedCustomizations || []).map(c => `<div style="padding-left:20px;font-size:11px;color:#666;">+ ${(c.name || c || '').toString().replace(/</g, '&lt;')}</div>`).join('')}${i.notes ? `<div style="padding-left:20px;font-size:10px;font-style:italic;">Note: ${i.notes.replace(/</g, '&lt;')}</div>` : ''}</div>`).join('')}<div class="divider">--------------------------------</div><div style="font-weight:bold;text-align:center;">Total Items: ${totalItems}</div><div class="divider">================================</div>${kotReprintNote}</body></html>`;

      if (supportsNativeAutoPrint()) {
        await printDocument({ html: kotHtml, type: 'kot', printSettings: printSettings || {} });
      } else {
        const pw = window.open('', '_blank', 'width=400,height=600');
        if (pw) { pw.document.write(kotHtml); pw.document.close(); pw.focus(); setTimeout(() => pw.print(), 400); }
      }
    } catch (error) {
      console.error('Error printing KOT:', error);
    } finally {
      setTimeout(() => setPrintingTables(prev => ({ ...prev, [tableId]: false })), 1000);
    }
  };

  const openManualPrintWindow = (order, table) => {
    const win = window.open('', '_blank', 'width=800,height=600');
    if (!win) { alert('Please allow popups to print'); return; }
    const q = quickBillSummary(order);
    const { items, subtotal, total } = q;
    const currencySymbol = getCurrencySymbol();
    const restaurantName = selectedRestaurant?.name || 'Restaurant';
    // Respect the Bill Sections toggles (custom footer / thank-you line / powered by) on this manual print path too
    const bl = printSettings?.billLayout || {};

    const itemsHtml = items.map(item => `<tr><td style="text-align:left;">${(item.name || '').replace(/</g, '&lt;')}</td><td style="text-align:center;">${item.quantity || 1}</td><td style="text-align:right;">${currencySymbol}${q.lineTotal(item).toFixed(2)}</td></tr>`).join('');
    const rowsHtml = quickBillRowsHtml(q, currencySymbol);

    const _tpIdLines = [];
    if (selectedRestaurant?.legalBusinessName && selectedRestaurant.legalBusinessName !== restaurantName) _tpIdLines.push(selectedRestaurant.legalBusinessName.replace(/</g, '&lt;'));
    if (selectedRestaurant?.address) _tpIdLines.push(selectedRestaurant.address.replace(/</g, '&lt;'));
    if (selectedRestaurant?.phone) _tpIdLines.push('Tel: ' + selectedRestaurant.phone);
    if (selectedRestaurant?.showGstOnInvoice && selectedRestaurant?.gstin) _tpIdLines.push('GSTIN: ' + selectedRestaurant.gstin);
    const _tpIdHtml = _tpIdLines.map(l => `<div style="font-size:11px;">${l}</div>`).join('');
    const _tpHeaderHtml = getBillHeaderHTML(restaurantName.replace(/</g, '&lt;'), _tpIdHtml, printSettings?.receiptLogo || null, '--- BILL ---');

    const billContent = `<!DOCTYPE html><html><head><title>Bill #${billNumberLabel(order)}</title><style>${getBillPrintCSS(printSettings?.billFontScale || printSettings?.billFontSize, printSettings?.billFontFamily, printSettings?.printerWidth, printSettings)}</style></head><body>${_tpHeaderHtml}<div class="divider">--------------------------------</div><div class="bill-info"><div><span>Bill#:</span><span><strong>${billNumberLabel(order)}</strong></span></div><div><span>Date:</span><span>${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })} ${new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}</span></div>${order.tableNumber || table?.name ? `<div><span>Table:</span><span>${order.tableNumber || table?.name}${order.floorName || table?.floor ? ` · ${order.floorName || table?.floor}` : ''}</span></div>` : ''}${order.customerInfo?.name ? `<div><span>Customer:</span><span>${(order.customerInfo.name || '').replace(/</g, '&lt;')}</span></div>` : ''}${['completed', 'paid', 'settled'].includes(String(order.status || '').toLowerCase()) && bl.showPayment !== false ? `<div><span>Payment:</span><span>${(order.paymentMethod || 'CASH').toUpperCase()}</span></div>` : ''}</div><div class="divider">--------------------------------</div><table><thead><tr><th style="text-align:left;width:55%;">Item</th><th style="text-align:center;width:15%;">Qty</th><th style="text-align:right;width:30%;">Amt</th></tr></thead><tbody>${itemsHtml}</tbody></table><div class="total-section"><div class="bill-info"><div><span>Subtotal:</span><span>${currencySymbol}${subtotal.toFixed(2)}</span></div></div>${rowsHtml}<div class="total-row"><span>TOTAL:</span><span>${currencySymbol}${total.toFixed(2)}</span></div>${buildInclusiveTaxNote({ ...order, currencySymbol }, printSettings)}</div><div class="divider">================================</div><div class="bill-footer">${buildCustomFooterHtml(bl, { notFinal: !['completed', 'paid', 'settled'].includes(String(order.status || '').toLowerCase()) })}${bl.showFooter !== false ? `<p>Thank you for dining with us!</p>` : ''}${bl.showPoweredBy !== false ? `<p style="font-size:10px;margin-top:4px;">Powered by DineOpen</p>` : ''}</div></body></html>`;

    win.document.write(billContent);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 500);
  };

  const handleQuickView = async (e, table) => {
    e.stopPropagation();
    if (!table.currentOrderId || quickViewLoading) return;
    setQuickViewLoading(table.id);
    try {
      const response = await apiClient.getOrderById(table.currentOrderId);
      const order = response.orders?.[0] || response.order || response;
      setQuickViewOrder({ ...order, tableName: table.name });
    } catch (err) {
      console.error('Quick view failed:', err);
    } finally {
      setQuickViewLoading(null);
    }
  };

  const handleTableAction = (action, table) => {
    setSelectedTable(table);
    setActiveDropdown(null);
    switch (action) {
      case 'take-order': {
        const floor = floors.find(f => (f.tables || []).some(t => t.id === table.id));
        const dashPath = `/dashboard?tableId=${table.id}&tableNo=${encodeURIComponent(table.name)}&floorId=${floor?.id}&floorName=${encodeURIComponent(floor?.name || '')}&from=tables`;
        router.push(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? `/mobile${dashPath}` : dashPath);
        break;
      }
      case 'book-table': {
        setBookingData(prev => ({ ...prev, bookingDate: selectedDate, partySize: Math.min(table.capacity, prev.partySize || 2) }));
        setSelectedTable(table); setReserveTableIds([table.id]); // pre-select the tapped table
        setBookingFromHeader(false); setShowBookingForm(true);
        break;
      }
      case 'out-of-service': updateTableStatus(table.id, 'out-of-service'); break;
      case 'cleaning': updateTableStatus(table.id, 'cleaning'); break;
      case 'make-available': updateTableStatus(table.id, 'available'); break;
      case 'view-order':
        if (table.currentOrderId) {
          const p = `/dashboard?orderId=${table.currentOrderId}&mode=edit&from=tables`;
          router.push(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? `/mobile${p}` : p);
        }
        else showWarning(t('tables.noActiveOrder'));
        break;
      case 'move-order': {
        const floor = floors.find(f => (f.tables || []).some(t => t.id === table.id));
        setMoveModalTable({ ...table, floorId: floor?.id, floorName: floor?.name });
        break;
      }
    }
  };

  const cancelBooking = async (bookingId) => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    try {
      await apiClient.cancelBooking(bookingId);
      fetchBookingsForDate(selectedDate);
      loadFloorsAndTables(selectedRestaurant.id, true);
      showSuccess(t('tables.bookingCancelled'));
    } catch (err) { showError(`Failed: ${err.message}`); }
  };

  const updateBookingStatus = async (bookingId, status) => {
    if (!isOnline) { showError('You are offline. Go online to make changes.'); return; }
    try {
      await apiClient.updateBooking(bookingId, { status });
      fetchBookingsForDate(selectedDate);
      if (status === 'completed' || status === 'cancelled' || status === 'no-show') {
        loadFloorsAndTables(selectedRestaurant.id, true);
      }
      showSuccess(`Booking ${status}`);
    } catch (err) { showError(`Failed: ${err.message}`); }
  };

  // ── Computed ───────────────────────────────────────────
  const totalTables = allTables.length;
  const isTodayDate = selectedDate === new Date().toISOString().split('T')[0];

  // Build per-table booking map for non-today dates
  const tableBookingsMap = useMemo(() => {
    const map = {};
    bookingsForDate.forEach(b => {
      if (b.tableId) {
        if (!map[b.tableId]) map[b.tableId] = [];
        map[b.tableId].push(b);
      }
    });
    return map;
  }, [bookingsForDate]);

  // TODAY's status of a table = its LIVE status (kept current by the realtime table/order events
  // and every floors refresh). tableStatusesForDate is a one-time snapshot taken when the date is
  // loaded; reading it first froze tiles — a QR order never turned its table occupied, and a
  // settled bill never freed it, until a manual refresh. It stays only as a fallback.
  const todayStatusOf = (t) => t.status || tableStatusesForDate[t.id] || 'available';

  // For non-today: count tables with bookings as "reserved", rest as "available"
  const stats = useMemo(() => isTodayDate ? {
    available: allTables.filter(t => todayStatusOf(t) === 'available').length,
    occupied: allTables.filter(t => ['occupied', 'serving'].includes(todayStatusOf(t))).length,
    reserved: allTables.filter(t => todayStatusOf(t) === 'reserved').length,
    other: allTables.filter(t => ['cleaning', 'out-of-service'].includes(todayStatusOf(t))).length,
  } : {
    available: allTables.filter(t => !tableBookingsMap[t.id]?.length).length,
    occupied: 0,
    reserved: allTables.filter(t => tableBookingsMap[t.id]?.length > 0).length,
    other: 0,
  }, [isTodayDate, allTables, tableStatusesForDate, tableBookingsMap]);

  // Sort tables:
  //  1) a saved manual `order` (from drag-drop rearrange) wins when present — same for all users.
  //  2) otherwise natural sort: alphabetic names A-Z, then numeric names 1,2,3...
  //     `numeric: true` makes "Banda 2" come before "Banda 10" (not 1,10,11,2 string order).
  const sortTables = (tablesArr) => {
    const ord = (x) => (x != null && Number.isFinite(Number(x)) ? Number(x) : null);
    return [...tablesArr].sort((a, b) => {
      const oa = ord(a.order), ob = ord(b.order);
      if (oa != null && ob != null && oa !== ob) return oa - ob;
      if (oa != null && ob == null) return -1;
      if (oa == null && ob != null) return 1;
      const nameA = (a.name || a.number || '').toString().trim();
      const nameB = (b.name || b.number || '').toString().trim();
      const numA = Number(nameA);
      const numB = Number(nameB);
      const isNumA = nameA !== '' && !isNaN(numA);
      const isNumB = nameB !== '' && !isNaN(numB);
      if (!isNumA && !isNumB) return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
      if (!isNumA && isNumB) return -1;
      if (isNumA && !isNumB) return 1;
      return numA - numB;
    });
  };

  // Current staff id/name (for the "My Tables" filter).
  const myId = userData.id || userData.userId || userData.uid || userData.staffId || null;
  const myName = userData.name || null;
  const isMyTable = (tbl) => (myId && tbl.waiterId === myId) || (myName && tbl.waiterName === myName);

  const filteredFloors = useMemo(() => (selectedFloorId === 'all' ? floors : floors.filter(f => f.id === selectedFloorId))
    .map(f => ({
      ...f,
      tables: sortTables(f.tables || []).filter(tbl => !myTablesOnly || isMyTable(tbl)),
    })), [selectedFloorId, floors, myTablesOnly, myId, myName]);

  const formatDate = (dateStr) => {
    const d = new Date(dateStr + 'T00:00:00');
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  };

  const isToday = isTodayDate;

  const changeDate = (delta) => {
    const d = new Date(selectedDate + 'T12:00:00');
    d.setDate(d.getDate() + delta);
    const newDate = d.toISOString().split('T')[0];
    setSelectedDate(newDate);
  };

  const getElapsed = (table) => {
    if (!table.lastOrderTime) return null;
    const d = table.lastOrderTime?.toDate ? table.lastOrderTime.toDate() : table.lastOrderTime?._seconds ? new Date(table.lastOrderTime._seconds * 1000) : new Date(table.lastOrderTime);
    if (isNaN(d.getTime())) return null;
    const mins = Math.floor((Date.now() - d.getTime()) / 60000);
    if (mins < 1) return t('tables.justNow');
    if (mins < 60) return `${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ${mins % 60}m`;
    const days = Math.floor(hours / 24);
    return `${days}d ${hours % 24}h`;
  };

  // Get elapsed hours for a table (used for aging threshold checks)
  const getElapsedHours = (table) => {
    if (!table.lastOrderTime) return 0;
    const d = table.lastOrderTime?.toDate ? table.lastOrderTime.toDate() : table.lastOrderTime?._seconds ? new Date(table.lastOrderTime._seconds * 1000) : new Date(table.lastOrderTime);
    if (isNaN(d.getTime())) return 0;
    return (Date.now() - d.getTime()) / (1000 * 60 * 60);
  };

  const formatCurrency = (amount) => {
    if (!amount && amount !== 0) return null;
    const symbol = getCurrencySymbol();
    return `${symbol}${Number(amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;
  };

  // ── Shimmer skeleton ───────────────────────────────────
  const shimmer = {
    background: 'linear-gradient(90deg, #e2e8f0 25%, #f1f5f9 50%, #e2e8f0 75%)',
    backgroundSize: '200% 100%', animation: 'tblShimmer 1.5s ease-in-out infinite',
  };

  if (loading) {
    return (
      <div style={{ height: '100vh', backgroundColor: '#f8fafc', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <style>{`@keyframes tblShimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }`}</style>
        {/* Header skeleton */}
        <div style={{ backgroundColor: 'white', borderBottom: '1px solid #f1f5f9', padding: '16px 24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '14px' }}>
            <div style={{ width: '42px', height: '42px', borderRadius: '12px', ...shimmer }} />
            <div><div style={{ width: '180px', height: '20px', borderRadius: '6px', ...shimmer, marginBottom: '6px' }} /><div style={{ width: '120px', height: '14px', borderRadius: '4px', ...shimmer }} /></div>
          </div>
          <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
            {[0, 1, 2, 3].map(i => <div key={i} style={{ width: '110px', height: '40px', borderRadius: '12px', ...shimmer, animationDelay: `${i * 0.1}s` }} />)}
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            {[0, 1, 2].map(i => <div key={i} style={{ width: '100px', height: '36px', borderRadius: '24px', ...shimmer, animationDelay: `${i * 0.1}s` }} />)}
          </div>
        </div>
        {/* Grid skeleton */}
        <div style={{ flex: 1, padding: isMobileEmbed ? '8px' : '24px', display: 'grid', gridTemplateColumns: isMobileEmbed ? `repeat(${mobileGridCols}, 1fr)` : isMobile ? 'repeat(2, 1fr)' : 'repeat(auto-fill, minmax(160px, 1fr))', gap: isMobileEmbed ? '6px' : '20px', alignContent: 'start' }}>
          {[...Array(isMobileEmbed ? 15 : 12)].map((_, i) => (
            <div key={i} style={{ borderRadius: isMobileEmbed ? '8px' : '12px', border: '1px solid #e5e7eb', padding: isMobileEmbed ? '6px 8px' : '12px', minHeight: isMobileEmbed ? '80px' : '120px', display: 'flex', flexDirection: 'column', gap: isMobileEmbed ? '4px' : '8px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <div style={{ width: '40px', height: '16px', borderRadius: '4px', ...shimmer, animationDelay: `${i * 0.05}s` }} />
                <div style={{ width: '8px', height: '8px', borderRadius: '50%', ...shimmer, animationDelay: `${i * 0.05}s` }} />
              </div>
              <div style={{ width: '52px', height: '10px', borderRadius: '4px', ...shimmer, animationDelay: `${i * 0.05}s` }} />
              <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <div style={{ width: '32px', height: '32px', borderRadius: '8px', ...shimmer, animationDelay: `${i * 0.05}s` }} />
              </div>
              <div style={{ width: '100%', height: '32px', borderRadius: '6px', ...shimmer, animationDelay: `${i * 0.05}s` }} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ height: '100vh', backgroundColor: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center', maxWidth: '400px', padding: '40px 24px', backgroundColor: 'white', borderRadius: '20px', boxShadow: '0 4px 24px rgba(0,0,0,0.06)' }}>
          <div style={{ width: '64px', height: '64px', backgroundColor: '#fef2f2', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
            <FaChair size={28} color="#ef4444" />
          </div>
          <h2 style={{ fontSize: '20px', fontWeight: '700', color: '#1f2937', margin: '0 0 8px' }}>{t('tables.noTablesYet')}</h2>
          <p style={{ fontSize: '14px', color: '#6b7280', margin: '0 0 24px', lineHeight: 1.5 }}>{t('tables.setUpRestaurant')}</p>
          <button onClick={() => router.push(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? '/mobile/dashboard' : '/dashboard')} style={{
            padding: '12px 28px', background: 'linear-gradient(135deg, #ef4444, #dc2626)', color: 'white',
            border: 'none', borderRadius: '12px', fontWeight: '600', fontSize: '14px', cursor: 'pointer',
            boxShadow: '0 4px 12px rgba(239,68,68,0.3)',
          }}>{t('tables.setUpRestaurantBtn')}</button>
        </div>
      </div>
    );
  }

  // ── Main render ────────────────────────────────────────
  return (
    <div style={{ height: '100vh', backgroundColor: '#f8fafc', overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <OfflineBanner />
      <style>{`
        @keyframes tblShimmer { 0% { background-position: -200% 0; } 100% { background-position: 200% 0; } }
        @keyframes tblFadeIn { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
        @keyframes tblDropdown { from { opacity: 0; transform: scale(0.96); } to { opacity: 1; transform: scale(1); } }
        @keyframes tblFade { from { opacity: 0; } to { opacity: 1; } }
        @keyframes tblSheet { from { opacity: 0; transform: translateY(12px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }
        @keyframes spin { to { transform: rotate(360deg); } }
        @keyframes dash { to { stroke-dashoffset: 0; } }
        @keyframes tblPulse { 0%,100% { opacity: 0.4; } 50% { opacity: 0.7; } }
        .tbl-card { transition: transform 0.2s ease, box-shadow 0.2s ease; cursor: pointer; }
        .tbl-card:hover { transform: translateY(-2px); box-shadow: 0 8px 16px -4px rgba(0,0,0,0.1) !important; }
        .tbl-action { transition: background 0.15s; }
        .tbl-action:hover { filter: brightness(0.95); }
      `}</style>

      {/* ─── HEADER ─── */}
      <div style={{ backgroundColor: 'white', borderBottom: '1px solid #f1f5f9', padding: isMobileEmbed ? '8px 12px' : focusOn ? '8px 16px' : isMobile ? '12px 16px' : '16px 24px' }}>
        {/* Row 1: Title + Date + Actions (hidden in Focus mode) */}
        {!focusOn && <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: isMobileEmbed ? '6px' : '12px', flexWrap: 'wrap', gap: isMobileEmbed ? '6px' : '12px' }}>
          {!isMobileEmbed && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', paddingLeft: isMobile && !(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__) ? '48px' : '0' }}>
              <div style={{ width: '42px', height: '42px', background: 'linear-gradient(135deg, #ef4444, #dc2626)', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 2px 8px rgba(239,68,68,0.3)' }}>
                <FaChair color="white" size={18} />
              </div>
              <div>
                <h1 style={{ fontSize: isMobile ? '18px' : '22px', fontWeight: '700', color: '#1f2937', margin: 0 }}>{t('tables.tableManagement')}</h1>
                <p style={{ fontSize: '13px', color: '#6b7280', margin: '2px 0 0', fontWeight: '500' }}>{selectedRestaurant?.name || ''}</p>
              </div>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '6px' : '10px', flexWrap: 'wrap', flex: isMobileEmbed ? 1 : undefined }}>
            {/* Date navigation */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '0', backgroundColor: 'white', borderRadius: isMobileEmbed ? '8px' : '12px', border: '1px solid #e2e8f0', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
              <button onClick={() => changeDate(-1)} style={{ width: isMobileEmbed ? '30px' : '36px', height: isMobileEmbed ? '30px' : '36px', borderRadius: isMobileEmbed ? '8px 0 0 8px' : '12px 0 0 12px', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#374151', borderRight: '1px solid #f1f5f9' }}>
                <FaChevronLeft size={isMobileEmbed ? 9 : 11} />
              </button>
              <div style={{ position: 'relative', padding: '0 4px' }}>
                <button onClick={() => document.getElementById('tbl-date-input')?.showPicker?.()} style={{
                  border: 'none', backgroundColor: 'transparent', cursor: 'pointer', padding: isMobileEmbed ? '4px 6px' : '6px 8px',
                  fontSize: isMobileEmbed ? '11px' : '13px', fontWeight: '700', color: isToday ? '#ef4444' : '#1f2937',
                  display: 'flex', alignItems: 'center', gap: '4px',
                }}>
                  <FaCalendarAlt size={isMobileEmbed ? 9 : 11} color={isToday ? '#ef4444' : '#9ca3af'} />
                  {isToday ? t('tables.today') : formatDate(selectedDate)}
                </button>
                <input id="tbl-date-input" type="date" value={selectedDate} onChange={e => { if (e.target.value) setSelectedDate(e.target.value); }} style={{ position: 'absolute', opacity: 0, width: 0, height: 0, top: 0, left: 0 }} />
              </div>
              <button onClick={() => changeDate(1)} style={{ width: isMobileEmbed ? '30px' : '36px', height: isMobileEmbed ? '30px' : '36px', borderRadius: isMobileEmbed ? '0 8px 8px 0' : '0 12px 12px 0', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#374151', borderLeft: '1px solid #f1f5f9' }}>
                <FaChevronRight size={isMobileEmbed ? 9 : 11} />
              </button>
              {!isToday && (
                <button onClick={() => setSelectedDate(new Date().toISOString().split('T')[0])} style={{ padding: isMobileEmbed ? '3px 8px' : '5px 12px', borderRadius: '8px', border: 'none', background: 'linear-gradient(135deg, #ef4444, #dc2626)', fontSize: isMobileEmbed ? '10px' : '11px', fontWeight: '700', color: 'white', cursor: 'pointer', marginLeft: '4px', marginRight: '4px' }}>{t('tables.today')}</button>
              )}
            </div>

            {/* Focus mode — hides the left menu and this header so staff only see the tables */}
            {!isMobileEmbed && (
              <button onClick={() => setTablesFocus(true)} title="Focus on tables (hide menu and header)" style={{
                height: '36px', padding: '0 12px', borderRadius: '10px', flexShrink: 0, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: '6px', fontSize: '13px', fontWeight: 600, whiteSpace: 'nowrap',
                border: '1px solid #e2e8f0', background: 'white', color: '#374151',
              }}>
                <FaExpand size={11} /> Focus
              </button>
            )}

            {/* Action buttons — icon-only on mobile embed */}
            {activeMainTab === 'tables' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '4px' : '10px', marginLeft: isMobileEmbed ? 'auto' : undefined }}>
                <button onClick={() => { setBookingFromHeader(true); setSelectedTable(null); setReserveTableIds([]); setBookingData(prev => ({ ...prev, bookingDate: selectedDate })); setShowBookingForm(true); }} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                  padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                  background: 'linear-gradient(135deg, #22c55e, #16a34a)', border: 'none', color: 'white',
                  fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(34,197,94,0.3)',
                  width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                }} title={t('tables.book')}>
                  <FaCalendarAlt size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && t('tables.book')}
                </button>
                {/* #1b Merge Bills — combine multiple occupied tables into one bill */}
                <button onClick={() => { setSelectedBillTableIds([]); setShowMergeBillsModal(true); }} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                  padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                  background: 'linear-gradient(135deg, #6366f1, #4f46e5)', border: 'none', color: 'white',
                  fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(99,102,241,0.3)',
                  width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                }} title="Merge Bills">
                  <FaLayerGroup size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'Merge Bills'}
                </button>
                {canResetTables && (
                  <button onClick={handleResetAllTables} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #ef4444, #dc2626)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(239,68,68,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title={t('tables.resetAll')}>
                    <FaTools size={11} /> {!isMobileEmbed && t('tables.resetAll')}
                  </button>
                )}
                {canAddTable && (
                  <button onClick={() => setShowAddModal(true)} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #3b82f6, #2563eb)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(59,130,246,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title={t('tables.add')}>
                    <FaPlus size={11} /> {!isMobileEmbed && t('tables.add')}
                  </button>
                )}
                <button onClick={() => setShowQRModal(true)} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                  padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                  background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', border: 'none', color: 'white',
                  fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(139,92,246,0.3)',
                  width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                }} title="QR Codes">
                  <FaQrcode size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'QR Codes'}
                </button>
                {['owner', 'admin', 'manager'].includes((userData.role || '').toLowerCase()) && (
                  <button onClick={openTurnTimes} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #0ea5e9, #0284c7)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(14,165,233,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title="Turn Times">
                    <FaClock size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'Turn Times'}
                  </button>
                )}
                {canRearrangeTables && floors.length > 0 && (
                  <button onClick={openRearrange} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #f59e0b, #d97706)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(217,119,6,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title="Rearrange tables">
                    <FaSortAmountDown size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'Rearrange'}
                    {/* amber theme (no purple) */}
                  </button>
                )}
                {canEditTableConfig && (
                  <button onClick={openMergeModal} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #14b8a6, #0d9488)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(20,184,166,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title="Merge Tables">
                    <FaLayerGroup size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'Merge'}
                  </button>
                )}
                {canEditTable && (
                  <button onClick={() => { setShowWaitlist(true); loadWaitlist(); }} style={{
                    position: 'relative',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: isMobileEmbed ? 0 : '6px',
                    padding: isMobileEmbed ? '6px' : '8px 16px', borderRadius: isMobileEmbed ? '8px' : '10px',
                    background: 'linear-gradient(135deg, #f97316, #ea580c)', border: 'none', color: 'white',
                    fontSize: '13px', fontWeight: '600', cursor: 'pointer', boxShadow: '0 2px 8px rgba(249,115,22,0.3)',
                    width: isMobileEmbed ? '30px' : undefined, height: isMobileEmbed ? '30px' : undefined,
                  }} title="Waitlist">
                    <FaConciergeBell size={isMobileEmbed ? 11 : 12} /> {!isMobileEmbed && 'Waitlist'}
                    {waitlist.length > 0 && (
                      <span style={{ position: 'absolute', top: '-6px', right: '-6px', minWidth: '18px', height: '18px', padding: '0 4px', borderRadius: '9px', background: '#dc2626', color: 'white', fontSize: '10px', fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2px solid white' }}>{waitlist.length}</span>
                    )}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>}

        {/* Tab Toggle + Floor Pills + Stats */}
        <div style={{ display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '6px' : '8px', marginBottom: isMobileEmbed ? '4px' : focusOn ? 0 : '10px', flexWrap: isMobileEmbed ? 'nowrap' : 'wrap', overflowX: isMobileEmbed ? 'auto' : undefined, WebkitOverflowScrolling: 'touch', msOverflowStyle: 'none', scrollbarWidth: 'none' }}>
          {/* Focus mode: menu button opens the hidden left nav */}
          {focusOn && (
            <button onClick={() => window.dispatchEvent(new Event('openNavSidebar'))} title="Menu" aria-label="Open menu" style={{
              width: '32px', height: '32px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', color: '#374151',
              cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
            }}>
              <FaBars size={13} />
            </button>
          )}
          {/* Tab toggle — compact pill */}
          <div style={{ display: 'flex', gap: '2px', backgroundColor: '#f1f5f9', borderRadius: isMobileEmbed ? '8px' : '10px', padding: '3px', flexShrink: 0 }}>
            {[
              { key: 'tables', label: isMobileEmbed ? (t('tables.tableManagement') || 'Tables') : (t('tables.tableManagement') || 'Tables'), icon: FaChair },
              { key: 'delivery-takeaway', label: isMobileEmbed ? 'D/T' : 'Delivery / Takeaway', icon: FaTruck },
            ].map(tab => (
              <button key={tab.key} onClick={() => setActiveMainTab(tab.key)} style={{
                padding: isMobileEmbed ? '4px 8px' : '6px 14px', borderRadius: isMobileEmbed ? '6px' : '8px', border: 'none',
                fontSize: isMobileEmbed ? '10px' : '12px', fontWeight: '600', cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '3px' : '5px', transition: 'all 0.2s', whiteSpace: 'nowrap',
                backgroundColor: activeMainTab === tab.key ? 'white' : 'transparent',
                color: activeMainTab === tab.key ? '#1f2937' : '#9ca3af',
                boxShadow: activeMainTab === tab.key ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
              }}>
                <tab.icon size={isMobileEmbed ? 9 : 11} /> {isMobileEmbed && tab.key === 'tables' ? '' : ''}{tab.label}
              </button>
            ))}
          </div>

          {/* Card size (bigger / compact) — grid view only */}
          {activeMainTab === 'tables' && viewMode === 'grid' && !isMobileEmbed && (
            <div style={{ flexShrink: 0 }}><TableCardSizeToggle size={cardSize} onChange={setCardSize} /></div>
          )}

          {/* Grid / Floor-plan view toggle */}
          {activeMainTab === 'tables' && (
            <div style={{ display: 'flex', gap: '2px', backgroundColor: '#f1f5f9', borderRadius: isMobileEmbed ? '8px' : '10px', padding: '3px', flexShrink: 0 }}>
              {[{ k: 'grid', I: FaTh, label: 'Grid' }, { k: 'floorplan', I: FaThLarge, label: 'Layout' }].map(v => (
                <button key={v.k} onClick={() => setViewMode(v.k)} title={`${v.label} view`} style={{
                  padding: isMobileEmbed ? '4px 8px' : '6px 12px', borderRadius: isMobileEmbed ? '6px' : '8px', border: 'none',
                  fontSize: isMobileEmbed ? '10px' : '12px', fontWeight: '600', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap',
                  backgroundColor: viewMode === v.k ? 'white' : 'transparent',
                  color: viewMode === v.k ? '#1f2937' : '#9ca3af',
                  boxShadow: viewMode === v.k ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                }}>
                  <v.I size={isMobileEmbed ? 9 : 11} /> {!isMobileEmbed && v.label}
                </button>
              ))}
            </div>
          )}

          {/* Divider */}
          {activeMainTab === 'tables' && <div style={{ width: '1px', height: '20px', backgroundColor: '#e2e8f0', flexShrink: 0 }} />}

          {/* Floor pills — inline, scrollable on mobile */}
          {activeMainTab === 'tables' && <>
            <button onClick={() => setSelectedFloorId('all')} style={{
              padding: isMobileEmbed ? '3px 8px' : '5px 12px', borderRadius: '20px', border: 'none', fontSize: isMobileEmbed ? '10px' : '12px', fontWeight: '600',
              cursor: 'pointer', display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '3px' : '5px', whiteSpace: 'nowrap', transition: 'all 0.2s', flexShrink: 0,
              ...(selectedFloorId === 'all'
                ? { backgroundColor: '#ef4444', color: 'white', boxShadow: '0 2px 6px rgba(239,68,68,0.25)' }
                : { backgroundColor: 'white', color: '#475569', border: '1px solid #e2e8f0' }),
            }}>
              {isMobileEmbed ? t('tables.allFloors')?.replace(/\s+/g, '') || 'All' : t('tables.allFloors')}
              <span style={{ padding: '0 4px', borderRadius: '8px', fontSize: isMobileEmbed ? '9px' : '10px', fontWeight: '700', backgroundColor: selectedFloorId === 'all' ? 'rgba(255,255,255,0.25)' : '#f1f5f9' }}>{totalTables}</span>
            </button>
            {floors.map(floor => {
              const floorTableCount = (floor.tables || []).length;
              const active = selectedFloorId === floor.id;
              return (
                <button key={floor.id} onClick={() => setSelectedFloorId(floor.id)} style={{
                  padding: isMobileEmbed ? '3px 8px' : '5px 12px', borderRadius: '20px', border: active ? 'none' : '1px solid #e2e8f0',
                  fontSize: isMobileEmbed ? '10px' : '12px', fontWeight: active ? '600' : '500', cursor: 'pointer', flexShrink: 0,
                  display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '3px' : '5px', whiteSpace: 'nowrap', transition: 'all 0.2s',
                  backgroundColor: active ? '#ef4444' : 'white', color: active ? 'white' : '#475569',
                  boxShadow: active ? '0 2px 6px rgba(239,68,68,0.25)' : 'none',
                }}>
                  {floor.name}
                  <span style={{ padding: '0 4px', borderRadius: '8px', fontSize: isMobileEmbed ? '9px' : '10px', fontWeight: '700', backgroundColor: active ? 'rgba(255,255,255,0.25)' : '#f1f5f9' }}>{floorTableCount}</span>
                </button>
              );
            })}
            {canAddTable && !isMobileEmbed && (
              <button onClick={() => setShowAddFloor(true)} style={{
                padding: '5px 12px', borderRadius: '20px', border: '1px dashed #d1d5db', backgroundColor: 'transparent',
                color: '#9ca3af', fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap', flexShrink: 0,
              }}>
                <FaPlus size={9} /> {t('tables.floor')}
              </button>
            )}
            {(myId || myName) && (
              <button onClick={() => setMyTablesOnly(v => !v)} title="Show only tables assigned to me" style={{
                padding: isMobileEmbed ? '3px 8px' : '5px 12px', borderRadius: '20px', fontSize: isMobileEmbed ? '10px' : '12px', fontWeight: '600',
                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', whiteSpace: 'nowrap', flexShrink: 0, transition: 'all 0.2s',
                ...(myTablesOnly
                  ? { backgroundColor: '#0d9488', color: 'white', border: 'none', boxShadow: '0 2px 6px rgba(13,148,136,0.25)' }
                  : { backgroundColor: 'white', color: '#0d9488', border: '1px solid #99f6e4' }),
              }}>
                <FaUser size={9} /> My Tables
              </button>
            )}
          </>}

          {/* Stats — compact dots on mobile embed, pushed right */}
          {activeMainTab === 'tables' && (
            <div style={{ display: 'flex', gap: isMobileEmbed ? '4px' : '6px', marginLeft: 'auto', alignItems: 'center', flexShrink: 0 }}>
              {[
                { label: t('tables.total'), count: totalTables, dot: '#64748b' },
                { label: isToday ? t('tables.available') : t('tables.free'), count: stats.available, dot: '#22c55e' },
                ...(isToday && stats.occupied > 0 ? [{ label: t('tables.occupied'), count: stats.occupied, dot: '#f59e0b' }] : []),
                ...(stats.reserved > 0 ? [{ label: isToday ? t('tables.reserved') : t('tables.booked'), count: stats.reserved, dot: '#3b82f6' }] : []),
                ...(isToday && stats.other > 0 ? [{ label: t('tables.other'), count: stats.other, dot: '#ef4444' }] : []),
              ].map(s => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '2px' : '4px', fontSize: isMobileEmbed ? '10px' : '12px', whiteSpace: 'nowrap' }} title={s.label}>
                  <div style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: s.dot }} />
                  <span style={{ fontWeight: '700', color: '#1f2937' }}>{s.count}</span>
                  {!isMobileEmbed && <span style={{ fontWeight: '500', color: '#9ca3af' }}>{s.label}</span>}
                </div>
              ))}
              {loadingTableStatuses && <div style={{ width: '14px', height: '14px', border: '2px solid #f3f4f6', borderTop: '2px solid #ef4444', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />}
            </div>
          )}

          {/* Focus mode: exit button at the end of the thin bar */}
          {focusOn && (
            <button onClick={() => setTablesFocus(false)} title="Exit focus mode" style={{
              height: '32px', padding: '0 12px', borderRadius: '8px', flexShrink: 0, cursor: 'pointer',
              display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 600, whiteSpace: 'nowrap',
              border: 'none', background: '#1f2937', color: 'white',
              marginLeft: activeMainTab === 'tables' ? undefined : 'auto',
            }}>
              <FaCompress size={11} /> Exit focus
            </button>
          )}
        </div>
      </div>

      {/* ─── DELIVERY/TAKEAWAY PANEL ─── */}
      {activeMainTab === 'delivery-takeaway' && (
        <DeliveryTakeawayPanel
          restaurantId={selectedRestaurant?.id}
          isMobile={isMobile}
          refreshSignal={pusherRefreshSignal}
          formatCurrency={formatCurrency}
        />
      )}

      {/* ─── SCROLLABLE CONTENT (Tables view) ─── */}
      {activeMainTab === 'tables' && (
      <>
      <div ref={scrollContainerRef} style={{ flex: 1, overflowY: 'auto', padding: isMobileEmbed ? '8px' : isMobile ? '16px' : '24px', position: 'relative' }}>

        {/* Loading overlay when changing dates */}
        {loadingTableStatuses && (
          <div style={{
            position: 'absolute', inset: 0, backgroundColor: 'rgba(248,250,252,0.7)', zIndex: 20,
            display: 'flex', alignItems: 'flex-start', justifyContent: 'center', paddingTop: '80px',
            animation: 'tblPulse 1.2s ease-in-out infinite',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', background: 'white', padding: '12px 24px', borderRadius: '12px', boxShadow: '0 4px 16px rgba(0,0,0,0.08)' }}>
              <div style={{ width: '18px', height: '18px', border: '2.5px solid #f3f4f6', borderTop: '2.5px solid #ef4444', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#6b7280' }}>{t('tables.loadingTables')}</span>
            </div>
          </div>
        )}

        {/* Floor sections */}
        {filteredFloors.map((floor) => {
          const tables = floor.tables || [];
          return (
            <div key={floor.id} style={{ marginBottom: isMobileEmbed ? '12px' : '32px' }}>
              {/* Floor header (only when showing all floors) */}
              {selectedFloorId === 'all' && (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: isMobileEmbed ? '6px' : '16px', paddingBottom: isMobileEmbed ? '4px' : '12px', borderBottom: '1px solid #f1f5f9' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: isMobileEmbed ? '6px' : '10px' }}>
                    <span style={{ fontSize: isMobileEmbed ? '13px' : '16px', fontWeight: '600', color: '#1f2937' }}>{floor.name}</span>
                    {floor.areaChargeType && floor.areaChargeType !== 'none' && (
                      <span style={{ fontSize: '11px', fontWeight: '600', backgroundColor: '#fff7ed', color: '#ea580c', padding: '2px 8px', borderRadius: '6px' }}>
                        {floor.areaChargeType === 'percentage' ? `+${floor.areaChargeValue}%` : `+${getCurrencySymbol()}${floor.areaChargeValue}`}
                      </span>
                    )}
                    <span style={{ fontSize: '12px', color: '#9ca3af' }}>{tables.length} {t('tables.tables')}</span>
                  </div>
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {/* Grid column toggle — mobile embed only */}
                    {isMobileEmbed && (
                      <>
                        <button
                          onClick={() => { setMobileGridCols('2'); localStorage.setItem('tableGridCols', '2'); }}
                          style={{ padding: '3px 6px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: mobileGridCols === '2' ? '#3b82f6' : '#f3f4f6', color: mobileGridCols === '2' ? '#fff' : '#6b7280' }}
                        ><FaThLarge size={11} /></button>
                        <button
                          onClick={() => { setMobileGridCols('3'); localStorage.setItem('tableGridCols', '3'); }}
                          style={{ padding: '3px 6px', border: 'none', borderRadius: '4px', cursor: 'pointer', background: mobileGridCols === '3' ? '#3b82f6' : '#f3f4f6', color: mobileGridCols === '3' ? '#fff' : '#6b7280' }}
                        ><FaTh size={11} /></button>
                      </>
                    )}
                    {(canEditTable || canDeleteTable) && (
                      <>
                        {canEditTable && <button onClick={() => startEditFloor(floor)} style={{ width: '28px', height: '28px', borderRadius: '8px', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9ca3af' }}><FaEdit size={12} /></button>}
                        {canDeleteTable && <button onClick={() => setDeleteFloorConfirm(floor)} style={{ width: '28px', height: '28px', borderRadius: '8px', border: 'none', backgroundColor: 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ef4444' }}><FaTrash size={12} /></button>}
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Table grid */}
              {tables.length === 0 ? (
                <div style={{ backgroundColor: 'white', borderRadius: '16px', border: '2px dashed #e2e8f0', padding: '48px 24px', textAlign: 'center' }}>
                  <FaChair size={36} color="#d1d5db" style={{ marginBottom: '12px' }} />
                  <div style={{ fontSize: '16px', fontWeight: '600', color: '#1f2937', marginBottom: '6px' }}>{t('tables.noTablesYetFloor')}</div>
                  <div style={{ fontSize: '14px', color: '#6b7280', marginBottom: '20px' }}>{t('tables.addTablesToFloor')}</div>
                  {canAddTable && (
                    <button onClick={() => { setSelectedFloorForTable(floor.id); setShowAddModal(true); }} style={{
                      padding: '10px 20px', background: 'linear-gradient(135deg, #3b82f6, #2563eb)', color: 'white',
                      border: 'none', borderRadius: '10px', fontWeight: '600', fontSize: '14px', cursor: 'pointer',
                    }}>
                      <FaPlus size={11} style={{ marginRight: '6px' }} /> {t('tables.addTable')}
                    </button>
                  )}
                </div>
              ) : (isToday && viewMode === 'floorplan') ? (
                <TableFloorPlan
                  floor={floor}
                  editable={canEditTableConfig}
                  statusInfo={getTableStatusInfo}
                  formatCurrency={formatCurrency}
                  onTableClick={(tbl) => handleTableAction(tbl.status === 'available' ? 'take-order' : 'view-order', tbl)}
                  onSaveLayout={saveFloorLayout}
                />
              ) : (
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: isMobileEmbed ? `repeat(${mobileGridCols}, 1fr)` : isMobile ? ((cardSize === 'xs' || cardSize === 'sm') ? 'repeat(3, 1fr)' : 'repeat(2, 1fr)') : tableGridColumns(cardSize),
                  gap: isMobileEmbed ? '8px' : isMobile ? '10px' : tableGridGap(cardSize),
                }}>
                  {(() => {
                    // Render a single table's card (used for normal tables AND for
                    // the sub-tables inside a split cluster). Self-contained.
                    const renderCard = (table) => {
                      const tblBookings = tableBookingsMap[table.id] || [];
                      const hasBookings = tblBookings.length > 0;
                      const tableStatus = isToday ? todayStatusOf(table) : (hasBookings ? 'reserved' : 'available');
                      return (
                        <TableCard
                          key={table.id}
                          size={cardSize}
                          table={table}
                          isToday={isToday}
                          isMobile={isMobile}
                          isMobileEmbed={isMobileEmbed}
                          posSettings={posSettings}
                          tblBookings={tblBookings}
                          tableStatus={tableStatus}
                          canEditTableConfig={canEditTableConfig}
                          canEditTable={canEditTable}
                          waitersCount={waiters.length}
                          activeDropdown={activeDropdown}
                          setActiveDropdown={setActiveDropdown}
                          hoveredTableId={hoveredTableId}
                          setHoveredTableId={setHoveredTableId}
                          printDropdownTable={printDropdownTable}
                          setPrintDropdownTable={setPrintDropdownTable}
                          printingTables={printingTables}
                          quickViewLoading={quickViewLoading}
                          getTableStatusInfo={getTableStatusInfo}
                          getElapsed={getElapsed}
                          getElapsedHours={getElapsedHours}
                          formatCurrency={formatCurrency}
                          t={t}
                          onTableAction={handleTableAction}
                          onQuickView={handleQuickView}
                          onPrintBill={handlePrintBill}
                          onPrintPreBill={handlePrintPreBill}
                          billMode={tableBillMode}
                          onPrintKOT={handlePrintKOT}
                          onEditTable={openEditTable}
                          onDeleteTable={(tbl) => deleteTable(tbl.id)}
                          onAssignServer={openAssignServer}
                          onLockedTap={(tbl, msg) => showWarning(msg)}
                          onSplitTable={openSplitTable}
                          onUnmerge={(tbl) => setUnmergeConfirm({ primaryTableId: tbl.mergePrimary ? tbl.id : tbl.mergedInto, name: tbl.mergePrimary ? tbl.name : (tbl.mergedIntoName || tbl.name) })}
                          onOpenBilling={(tbl) => {
                            if (tbl.currentOrderId) {
                              setBillingModalTable(tbl);
                              setBillingModalOpen(true);
                            } else {
                              handleTableAction('make-available', tbl);
                            }
                          }}
                          onMoveOrder={(tbl) => handleTableAction('move-order', tbl)}
                          onBookTable={(tbl) => {
                            setSelectedTable(tbl);
                            setReserveTableIds([tbl.id]); // pre-select the tapped table
                            setBookingData(prev => ({ ...prev, bookingDate: selectedDate, partySize: Math.min(tbl.capacity, prev.partySize || 2) }));
                            setBookingFromHeader(false);
                            setShowBookingForm(true);
                          }}
                          // Dynamic parties (Path A): the sibling parties of this base table + handlers.
                          parties={tables.filter(x => x.isPartyTable && x.partyOfTableId === table.id).sort((a, b) => (a.partyLabel || '').localeCompare(b.partyLabel || ''))}
                          onAddParty={handleAddParty}
                          onOpenParty={(pt) => {
                            const pst = isToday ? todayStatusOf(pt) : 'available';
                            handleTableAction(pst === 'available' ? 'take-order' : 'view-order', pt);
                          }}
                          // ⋮ opens the clean centered options modal instead of an inline dropdown.
                          onOpenActions={(tbl) => setActionsSheetTable(tbl)}
                          // "Checks" opens the per-party panel (Open/KOT/Bill per check).
                          onOpenChecks={(tbl) => setChecksSheetTable(tbl)}
                        />
                      );
                    };
                    return tables.map((table) => {
                      // Sub-tables + party siblings are rendered inside their base card, not standalone.
                      if (table.isSubTable || table.isPartyTable) return null;
                      // A split parent renders as a full-width cluster of its sub-tables.
                      if (table.isSplit) {
                        const subs = tables.filter(s => s.isSubTable && s.parentTableId === table.id)
                          .sort((a, b) => (a.subLabel || '').localeCompare(b.subLabel || ''));
                        // Compact POS-style block: header bar + tight 2-col grid of small seat cells.
                        // Occupied cells fill with their status colour; available stay light. One tap
                        // takes an order (available) or opens the running order (occupied) — same as a card.
                        return (
                          <div key={table.id} style={{
                            // Occupies ONE card slot (like a normal table) — clean, uniform grid.
                            border: '1px solid #e5e7eb', background: '#fff',
                            borderRadius: '12px', overflow: 'hidden', display: 'flex', flexDirection: 'column',
                            boxShadow: '0 1px 3px rgba(0,0,0,0.05)', minHeight: isMobileEmbed ? 'auto' : '120px',
                          }}>
                            {/* Header */}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 10px', borderBottom: '1px solid #f1f5f9', gap: '6px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '5px', minWidth: 0 }}>
                                <span style={{ fontWeight: 800, color: '#111827', fontSize: '14px' }}>{tableLabel(table)}</span>
                                <span style={{ fontSize: '9px', fontWeight: 700, color: '#7c3aed', background: '#f3e8ff', padding: '1px 6px', borderRadius: '999px' }}>{t('tables.split') || 'Split'} · {subs.length}</span>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '2px', flexShrink: 0 }}>
                                {isToday && (
                                  <button onClick={() => setActionsSheetTable(table)} title={t('tables.manage') || 'Options'} style={{
                                    width: '26px', height: '26px', padding: 0, background: '#ffffff', color: '#475569', border: '1px solid #e2e8f0',
                                    borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 1px 2px rgba(0,0,0,0.10)',
                                  }}>
                                    <FaCog size={12} />
                                  </button>
                                )}
                                {canEditTableConfig && (
                                  <button onClick={() => setUnsplitConfirm({ tableId: table.id, name: table.name })} title={t('tables.unsplit') || 'Un-split'} style={{
                                    width: '22px', height: '22px', padding: 0, background: 'transparent', color: '#94a3b8', border: 'none',
                                    borderRadius: '6px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                  }}>
                                    <FaTimes size={11} />
                                  </button>
                                )}
                              </div>
                            </div>
                            {/* Square sub-table tiles */}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px', padding: '8px', flex: 1 }}>
                              {subs.length === 0
                                ? <div style={{ fontSize: '12px', color: '#9ca3af', padding: '6px', gridColumn: '1 / -1' }}>{t('tables.noSubTables') || 'No sub-tables'}</div>
                                : subs.map(s => {
                                    const st = isToday ? todayStatusOf(s) : 'available';
                                    const info = getTableStatusInfo(st);
                                    const occupied = st !== 'available';
                                    return (
                                      <button key={s.id}
                                        onClick={() => handleTableAction(st === 'available' ? 'take-order' : 'view-order', s)}
                                        title={`${s.name} · ${info.label}`}
                                        style={{
                                          cursor: 'pointer', borderRadius: '9px',
                                          border: `1.5px solid ${occupied ? info.color : info.border}`,
                                          background: occupied ? info.color : info.bg,
                                          color: occupied ? '#fff' : info.text,
                                          minHeight: '42px', position: 'relative',
                                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                                          fontWeight: 800, fontSize: '15px', transition: 'all 0.12s',
                                        }}>
                                        {s.subLabel || s.name}
                                        <span style={{ position: 'absolute', top: '5px', right: '6px', width: '6px', height: '6px', borderRadius: '50%', background: occupied ? '#fff' : info.color }} />
                                      </button>
                                    );
                                  })}
                            </div>
                          </div>
                        );
                      }
                      // Per-chair (chair mode): a table with 2+ open chair orders splits
                      // into one mini-card per chair. Otherwise the normal card is used —
                      // so single-order tables and non-chair restaurants are unchanged.
                      if (chairModeEnabled) {
                        const tOrders = chairOrdersByTable[String(table.name || '').trim().toLowerCase()] || [];
                        const chairOrders = tOrders.filter(o => o?.chairNumber != null && String(o.chairNumber).trim() !== '');
                        if (chairOrders.length >= 2) {
                          return (
                            <ChairCluster
                              key={table.id}
                              table={table}
                              orders={tOrders}
                              formatCurrency={formatCurrency}
                              getElapsed={getElapsed}
                              onOpenOrder={(synth) => handleTableAction('view-order', synth)}
                              onBill={(synth) => { if (synth.currentOrderId) { setBillingModalTable(synth); setBillingModalOpen(true); } }}
                              onPrintBill={(synth) => handlePrintBill(synth)}
                              onPrintPreBill={(synth) => handlePrintPreBill(synth)}
                              billMode={tableBillMode}
                              onPrintKOT={(synth) => handlePrintKOT(synth)}
                              onQuickView={(e, synth) => handleQuickView(e, synth)}
                              onNewChair={(tbl) => handleTableAction('take-order', tbl)}
                            />
                          );
                        }
                      }
                      return renderCard(table);
                    });
                  })()}
                </div>
              )}
            </div>
          );
        })}

        {/* ─── BOOKINGS PANEL ─── */}
        <div style={{ backgroundColor: 'white', borderRadius: '16px', border: '1px solid #f1f5f9', boxShadow: '0 2px 12px rgba(0,0,0,0.04)', overflow: 'hidden', marginBottom: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #f1f5f9', gap: '12px', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div style={{ width: '32px', height: '32px', borderRadius: '10px', background: 'linear-gradient(135deg, #eff6ff, #dbeafe)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FaCalendarAlt size={13} color="#3b82f6" />
              </div>
              <span style={{ fontSize: '15px', fontWeight: '700', color: '#1f2937' }}>{t('tables.reservations') || 'Reservations'}</span>
              {bookingsForDate.length > 0 && (
                <span style={{ fontSize: '12px', fontWeight: '700', backgroundColor: '#eff6ff', color: '#2563eb', padding: '3px 10px', borderRadius: '10px' }}>{bookingsForDate.length}</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {/* Day / Upcoming segmented tab */}
              <div style={{ display: 'inline-flex', background: '#f1f5f9', borderRadius: '10px', padding: '3px' }}>
                {[
                  { key: 'day', label: isToday ? (t('tables.today') || 'Today') : formatDate(selectedDate) },
                  { key: 'upcoming', label: t('tables.upcoming') || 'Upcoming' },
                ].map(tab => {
                  const active = bookingScope === tab.key;
                  return (
                    <button key={tab.key} onClick={() => setBookingScope(tab.key)} style={{
                      padding: '6px 14px', borderRadius: '8px', border: 'none', cursor: 'pointer',
                      fontSize: '12px', fontWeight: 700,
                      background: active ? '#fff' : 'transparent',
                      color: active ? '#2563eb' : '#64748b',
                      boxShadow: active ? '0 1px 3px rgba(0,0,0,0.10)' : 'none',
                      transition: 'all 0.15s',
                    }}>{tab.label}</button>
                  );
                })}
              </div>
              {loadingBookings && <div style={{ width: '16px', height: '16px', border: '2px solid #f3f4f6', borderTop: '2px solid #3b82f6', borderRadius: '50%', animation: 'spin 1s linear infinite' }} />}
              <button onClick={() => { setBookingFromHeader(true); setSelectedTable(null); setReserveTableIds([]); setBookingData(prev => ({ ...prev, bookingDate: selectedDate })); setShowBookingForm(true); }} style={{
                padding: '6px 14px', borderRadius: '8px', border: 'none',
                background: 'linear-gradient(135deg, #3b82f6, #2563eb)', color: 'white',
                fontSize: '12px', fontWeight: 600, cursor: 'pointer',
                display: 'flex', alignItems: 'center', gap: '5px',
              }}>
                <FaPlus size={9} /> {t('tables.add')}
              </button>
            </div>
          </div>
          {bookingsForDate.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center' }}>
              <div style={{ width: '48px', height: '48px', borderRadius: '50%', background: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                <FaCalendarAlt size={20} color="#d1d5db" />
              </div>
              <p style={{ fontSize: '14px', fontWeight: 600, color: '#6b7280', margin: '0 0 4px' }}>{t('tables.noBookings')}</p>
              <p style={{ fontSize: '12px', color: '#9ca3af', margin: 0 }}>{t('tables.noReservationsFor')} {isToday ? t('tables.today').toLowerCase() : formatDate(selectedDate)}</p>
            </div>
          ) : (
            <div>
              {bookingsForDate.map((booking, i) => {
                const bStatus = booking.status || 'confirmed';
                const bColors = {
                  confirmed: { bg: '#f0fdf4', text: '#166534', dot: '#22c55e', label: t('tables.confirmed') },
                  arrived: { bg: '#eff6ff', text: '#1e40af', dot: '#3b82f6', label: t('tables.arrived') },
                  completed: { bg: '#f8fafc', text: '#475569', dot: '#64748b', label: t('tables.completed') },
                  cancelled: { bg: '#f1f5f9', text: '#64748b', dot: '#9ca3af', label: t('tables.cancelled') },
                  'no-show': { bg: '#fef2f2', text: '#991b1b', dot: '#ef4444', label: t('tables.noShow') },
                };
                const bc = bColors[bStatus] || bColors.confirmed;
                const tableLabel = (booking.tableNames && booking.tableNames.length)
                  ? booking.tableNames.join(', ')
                  : (booking.tableId ? (allTables.find(t => t.id === booking.tableId)?.name || '?') : null);
                // In the "Upcoming" tab, break the list into clean per-date sections.
                const showDateHeader = bookingScope === 'upcoming' &&
                  (i === 0 || bookingsForDate[i - 1].bookingDate !== booking.bookingDate);
                return (
                  <div key={booking.id || i}>
                  {showDateHeader && (
                    <div style={{ padding: '10px 20px 6px', fontSize: '11px', fontWeight: 800, letterSpacing: '0.04em', textTransform: 'uppercase', color: '#94a3b8', background: '#fafbfc', borderBottom: '1px solid #f1f5f9' }}>
                      {formatDate(booking.bookingDate)}
                    </div>
                  )}
                  <div style={{
                    padding: '16px 20px', borderBottom: i < bookingsForDate.length - 1 ? '1px solid #f8fafc' : 'none',
                    display: 'flex', gap: '14px', alignItems: 'flex-start',
                  }}>
                    {/* Time column */}
                    <div style={{ minWidth: '64px', textAlign: 'center', flexShrink: 0 }}>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#1f2937', whiteSpace: 'nowrap' }}>
                        {fmtBookingTime(booking.bookingTime)}
                      </div>
                      <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: bc.dot, margin: '6px auto 0', boxShadow: `0 0 0 3px ${bc.dot}20` }} />
                    </div>

                    {/* Main info */}
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                        <span style={{ fontSize: '14px', fontWeight: '700', color: '#1f2937' }}>{booking.customerName || t('tables.guest')}</span>
                        <span style={{ fontSize: '11px', fontWeight: '600', padding: '2px 8px', borderRadius: '8px', backgroundColor: bc.bg, color: bc.text }}>{bc.label}</span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', fontSize: '12px', color: '#6b7280' }}>
                        <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <FaUsers size={10} /> {booking.partySize || '?'} {(booking.partySize || 0) !== 1 ? t('tables.guests') : t('tables.guest')}
                        </span>
                        {tableLabel && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <FaChair size={10} /> {t('tables.table')} {tableLabel}
                          </span>
                        )}
                        {booking.customerPhone && (
                          <span style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <FaPhoneAlt size={9} /> {booking.customerPhone}
                          </span>
                        )}
                      </div>
                      {booking.notes && (
                        <div style={{ fontSize: '12px', color: '#9ca3af', marginTop: '4px', fontStyle: 'italic' }}>
                          {booking.notes}
                        </div>
                      )}
                    </div>

                    {/* Actions */}
                    {bStatus === 'confirmed' && (
                      <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                        <button onClick={() => updateBookingStatus(booking.id, 'arrived')} title={t('tables.checkIn')} style={{
                          padding: '6px 12px', borderRadius: '8px', border: '1px solid #d1fae5', backgroundColor: '#f0fdf4',
                          cursor: 'pointer', fontSize: '11px', fontWeight: 600, color: '#059669',
                          display: 'flex', alignItems: 'center', gap: '4px',
                        }}>
                          <FaCheck size={9} /> {t('tables.checkIn')}
                        </button>
                        <button onClick={() => cancelBooking(booking.id)} title={t('tables.cancel')} style={{
                          width: '32px', height: '32px', borderRadius: '8px', border: '1px solid #fecaca', backgroundColor: '#fef2f2',
                          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ef4444',
                        }}>
                          <FaTimes size={10} />
                        </button>
                      </div>
                    )}
                    {bStatus === 'arrived' && (
                      <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                        <button onClick={() => updateBookingStatus(booking.id, 'completed')} title={t('tables.done')} style={{
                          padding: '6px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', backgroundColor: 'white',
                          cursor: 'pointer', fontSize: '11px', fontWeight: 600, color: '#475569',
                          display: 'flex', alignItems: 'center', gap: '4px',
                        }}>
                          <FaCheck size={9} /> {t('tables.done')}
                        </button>
                        <button onClick={() => updateBookingStatus(booking.id, 'no-show')} title={t('tables.noShow')} style={{
                          width: '32px', height: '32px', borderRadius: '8px', border: '1px solid #fecaca', backgroundColor: '#fef2f2',
                          cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#ef4444',
                        }}>
                          <FaBan size={10} />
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
      </div>
      </>
      )}

      {/* ─── DELETE FLOOR CONFIRMATION MODAL ─── */}
      {deleteFloorConfirm && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 10002, padding: '20px'
        }}>
          <div style={{
            backgroundColor: 'white', padding: '28px', borderRadius: '16px',
            maxWidth: '400px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.15)'
          }}>
            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <div style={{
                width: '56px', height: '56px', borderRadius: '50%',
                backgroundColor: '#fef2f2', display: 'flex', alignItems: 'center',
                justifyContent: 'center', margin: '0 auto 16px'
              }}>
                <FaTrash size={22} color="#ef4444" />
              </div>
              <h3 style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: '0 0 8px 0' }}>
                {t('tables.deleteFloor')}
              </h3>
              <p style={{ fontSize: '14px', color: '#6b7280', margin: 0, lineHeight: '1.5' }}>
                {t('tables.deleteFloorConfirm', { name: deleteFloorConfirm.name })}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => setDeleteFloorConfirm(null)}
                disabled={deletingFloor}
                style={{
                  flex: 1, padding: '12px', borderRadius: '10px',
                  border: '2px solid #e5e7eb', backgroundColor: 'white',
                  color: '#6b7280', fontWeight: '600', fontSize: '14px', cursor: 'pointer'
                }}
              >
                {t('tables.cancel')}
              </button>
              <button
                onClick={() => deleteFloor(deleteFloorConfirm.id)}
                disabled={deletingFloor}
                style={{
                  flex: 1, padding: '12px', borderRadius: '10px',
                  border: 'none', backgroundColor: '#ef4444',
                  color: 'white', fontWeight: '600', fontSize: '14px',
                  cursor: deletingFloor ? 'not-allowed' : 'pointer',
                  opacity: deletingFloor ? 0.7 : 1
                }}
              >
                {deletingFloor ? t('tables.deleting') : t('tables.delete')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── DELETE TABLE CONFIRM (styled modal, replaces native confirm) ─── */}
      {deleteTableConfirm && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10002, padding: '20px' }}>
          <div style={{ backgroundColor: 'white', padding: '28px', borderRadius: '16px', maxWidth: '400px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.15)' }}>
            <div style={{ textAlign: 'center', marginBottom: '20px' }}>
              <div style={{ width: '56px', height: '56px', borderRadius: '50%', backgroundColor: '#fef2f2', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 16px' }}>
                <FaTrash size={22} color="#ef4444" />
              </div>
              <h3 style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: '0 0 8px 0' }}>{t('tables.delete') || 'Delete'} {t('tables.table') || 'Table'}</h3>
              <p style={{ fontSize: '14px', color: '#6b7280', margin: 0, lineHeight: '1.5' }}>
                {t('tables.deleteTableNamed', { name: deleteTableConfirm.name }) || `Delete table "${deleteTableConfirm.name}"? This cannot be undone.`}
              </p>
            </div>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button onClick={() => setDeleteTableConfirm(null)} disabled={tableCfgSaving} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: '2px solid #e5e7eb', backgroundColor: 'white', color: '#6b7280', fontWeight: '600', fontSize: '14px', cursor: 'pointer' }}>{t('tables.cancel') || 'Cancel'}</button>
              <button onClick={confirmDeleteTable} disabled={tableCfgSaving} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#ef4444', color: 'white', fontWeight: '600', fontSize: '14px', cursor: tableCfgSaving ? 'not-allowed' : 'pointer', opacity: tableCfgSaving ? 0.7 : 1 }}>{tableCfgSaving ? (t('tables.deleting') || 'Deleting...') : (t('tables.delete') || 'Delete')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── EDIT TABLE MODAL (name / seats — owner/admin only) ─── */}
      {editTableModal && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 10002, padding: '20px' }}>
          <div style={{ backgroundColor: 'white', padding: '28px', borderRadius: '16px', maxWidth: '400px', width: '100%', boxShadow: '0 8px 32px rgba(0,0,0,0.15)' }}>
            <h3 style={{ fontSize: '18px', fontWeight: '600', color: '#1f2937', margin: '0 0 20px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FaEdit size={16} color="#2563eb" /> {t('tables.editTable') || 'Edit Table'}
            </h3>
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>{t('tables.tableName') || 'Table Name'}</label>
            <input
              autoFocus
              value={editTableModal.name}
              onChange={(e) => setEditTableModal(m => ({ ...m, name: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') saveTableEdit(); }}
              placeholder="e.g. 1, Patio A, Bar 3"
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', marginBottom: '16px', boxSizing: 'border-box' }}
            />
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>{t('tables.seats') || 'Seats'}</label>
            <input
              type="number" min="1"
              value={editTableModal.capacity}
              onChange={(e) => setEditTableModal(m => ({ ...m, capacity: e.target.value }))}
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', marginBottom: '16px', boxSizing: 'border-box' }}
            />
            <label style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>Display no. (optional)</label>
            <input
              value={editTableModal.displayNo}
              maxLength={10}
              onChange={(e) => setEditTableModal(m => ({ ...m, displayNo: e.target.value }))}
              onKeyDown={(e) => { if (e.key === 'Enter') saveTableEdit(); }}
              placeholder="e.g. 1"
              style={{ width: '100%', padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: '10px', fontSize: '14px', outline: 'none', marginBottom: '6px', boxSizing: 'border-box' }}
            />
            <p style={{ fontSize: '12px', color: '#6b7280', margin: '0 0 20px 0', lineHeight: 1.4 }}>
              Shown before the name on table screens, e.g. &quot;1 · BAR&quot;. The table name, QR codes and orders do not change.
            </p>
            <div style={{ display: 'flex', gap: '12px' }}>
              <button onClick={() => setEditTableModal(null)} disabled={tableCfgSaving} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: '2px solid #e5e7eb', backgroundColor: 'white', color: '#6b7280', fontWeight: '600', fontSize: '14px', cursor: 'pointer' }}>{t('tables.cancel') || 'Cancel'}</button>
              <button onClick={saveTableEdit} disabled={tableCfgSaving || !String(editTableModal.name).trim()} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', backgroundColor: '#2563eb', color: 'white', fontWeight: '600', fontSize: '14px', cursor: (tableCfgSaving || !String(editTableModal.name).trim()) ? 'not-allowed' : 'pointer', opacity: (tableCfgSaving || !String(editTableModal.name).trim()) ? 0.6 : 1 }}>{tableCfgSaving ? (t('tables.saving') || 'Saving...') : (t('common.save') || 'Save')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ─── ADD TABLE MODAL ─── */}
      {showAddModal && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setShowAddModal(false)}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', boxShadow: '0 24px 48px rgba(0,0,0,0.12)', width: '100%', maxWidth: '480px', maxHeight: '85vh', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '24px 24px 0' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>{t('tables.addTableTitle')}</h3>
                <button onClick={() => setShowAddModal(false)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>
              {/* Mode toggle */}
              <div style={{ display: 'flex', backgroundColor: '#f1f5f9', padding: '4px', borderRadius: '12px', gap: '4px', marginBottom: '20px' }}>
                {['single', 'bulk'].map(mode => (
                  <button key={mode} onClick={() => setAddMode(mode)} style={{
                    flex: 1, padding: '8px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                    backgroundColor: addMode === mode ? 'white' : 'transparent',
                    color: addMode === mode ? '#1f2937' : '#6b7280',
                    boxShadow: addMode === mode ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                  }}>{mode === 'single' ? t('tables.singleTable') : t('tables.bulkAdd')}</button>
                ))}
              </div>
            </div>
            <div style={{ padding: '0 24px 24px' }}>
              {/* Floor selector */}
              <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.floor')}</label>
              <select value={selectedFloorForTable || ''} onChange={e => setSelectedFloorForTable(e.target.value)} style={{
                width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '16px', outline: 'none',
              }}>
                <option value="">{t('tables.selectFloor')}</option>
                {floors.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>

              {addMode === 'single' ? (
                <>
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.tableName')}</label>
                  <input value={newTable.name} onChange={e => setNewTable(p => ({ ...p, name: e.target.value }))} placeholder="e.g. T1, VIP 1" style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box' }} />
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.capacity')}</label>
                  <input type="number" value={newTable.capacity} onChange={e => setNewTable(p => ({ ...p, capacity: e.target.value }))} min={1} max={20} style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '20px', outline: 'none', boxSizing: 'border-box' }} />
                  <button onClick={addTable} disabled={actionLoading || !newTable.name.trim() || !selectedFloorForTable} style={{
                    width: '100%', padding: '14px', borderRadius: '12px', border: 'none', fontWeight: '600', fontSize: '15px', cursor: 'pointer',
                    background: newTable.name.trim() && selectedFloorForTable && !actionLoading ? 'linear-gradient(135deg, #3b82f6, #2563eb)' : '#e2e8f0',
                    color: newTable.name.trim() && selectedFloorForTable && !actionLoading ? 'white' : '#9ca3af',
                    opacity: actionLoading ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                  }}>{actionLoading ? <><FaSpinner size={14} className="animate-spin" /> {t('tables.adding')}</> : t('tables.addTable')}</button>
                </>
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '12px', marginBottom: '16px' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.fromNumber')}</label>
                      <input type="number" value={bulkTableData.fromNumber} onChange={e => setBulkTableData(p => ({ ...p, fromNumber: e.target.value }))} placeholder="1" style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', outline: 'none', boxSizing: 'border-box' }} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.toNumber')}</label>
                      <input type="number" value={bulkTableData.toNumber} onChange={e => setBulkTableData(p => ({ ...p, toNumber: e.target.value }))} placeholder="10" style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', outline: 'none', boxSizing: 'border-box' }} />
                    </div>
                  </div>
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.seatsPerTable')}</label>
                  <input type="number" value={bulkTableData.capacity} onChange={e => setBulkTableData(p => ({ ...p, capacity: e.target.value }))} min={1} max={20} style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '12px', outline: 'none', boxSizing: 'border-box' }} />
                  {bulkTableData.fromNumber && bulkTableData.toNumber && parseInt(bulkTableData.toNumber) >= parseInt(bulkTableData.fromNumber) && (
                    <div style={{ backgroundColor: '#f8fafc', borderRadius: '12px', padding: '12px 14px', border: '1px solid #f1f5f9', marginBottom: '16px', fontSize: '13px', color: '#6b7280' }}>
                      {t('tables.willCreate')} <strong style={{ color: '#1f2937' }}>{parseInt(bulkTableData.toNumber) - parseInt(bulkTableData.fromNumber) + 1}</strong> {t('tables.tables')} ({bulkTableData.fromNumber} – {bulkTableData.toNumber})
                    </div>
                  )}
                  <button onClick={bulkAddTables} disabled={actionLoading || !bulkTableData.fromNumber || !bulkTableData.toNumber || !selectedFloorForTable} style={{
                    width: '100%', padding: '14px', borderRadius: '12px', border: 'none', fontWeight: '600', fontSize: '15px', cursor: 'pointer',
                    background: bulkTableData.fromNumber && bulkTableData.toNumber && selectedFloorForTable && !actionLoading ? 'linear-gradient(135deg, #3b82f6, #2563eb)' : '#e2e8f0',
                    color: bulkTableData.fromNumber && bulkTableData.toNumber && selectedFloorForTable && !actionLoading ? 'white' : '#9ca3af',
                    opacity: actionLoading ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                  }}>{actionLoading ? <><FaSpinner size={14} className="animate-spin" /> {t('tables.creating')}</> : t('tables.createTables')}</button>
                </>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ─── ADD/EDIT FLOOR MODAL ─── */}
      {(showAddFloor || showEditFloor) && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => { setShowAddFloor(false); setShowEditFloor(false); setFloorModalTab('details'); }}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', boxShadow: '0 24px 48px rgba(0,0,0,0.12)', width: '100%', maxWidth: '420px', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '24px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>{showEditFloor ? t('tables.editFloor') : t('tables.addFloor')}</h3>
                <button onClick={() => { setShowAddFloor(false); setShowEditFloor(false); setFloorModalTab('details'); }} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>

              {/* Tabs - only show "Floor Order" tab when editing */}
              {showEditFloor && (
                <div style={{ display: 'flex', gap: '4px', marginBottom: '20px', backgroundColor: '#f1f5f9', borderRadius: '10px', padding: '3px' }}>
                  <button onClick={() => setFloorModalTab('details')} style={{
                    flex: 1, padding: '8px 12px', borderRadius: '8px', border: 'none', fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                    backgroundColor: floorModalTab === 'details' ? 'white' : 'transparent',
                    color: floorModalTab === 'details' ? '#1f2937' : '#6b7280',
                    boxShadow: floorModalTab === 'details' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  }}><FaEdit size={11} style={{ marginRight: '6px' }} />{t('tables.details')}</button>
                  <button onClick={() => setFloorModalTab('order')} style={{
                    flex: 1, padding: '8px 12px', borderRadius: '8px', border: 'none', fontSize: '13px', fontWeight: '600', cursor: 'pointer',
                    backgroundColor: floorModalTab === 'order' ? 'white' : 'transparent',
                    color: floorModalTab === 'order' ? '#1f2937' : '#6b7280',
                    boxShadow: floorModalTab === 'order' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                  }}><FaSortAmountDown size={11} style={{ marginRight: '6px' }} />{t('tables.floorOrder')}</button>
                </div>
              )}

              {/* Details tab */}
              {floorModalTab === 'details' && (<>
                <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.floorName')}</label>
                <input value={newFloor.name} onChange={e => setNewFloor(p => ({ ...p, name: e.target.value }))} placeholder="e.g. Ground Floor, Terrace" style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box' }} />
                <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.description')}</label>
                <input value={newFloor.description} onChange={e => setNewFloor(p => ({ ...p, description: e.target.value }))} placeholder="Optional description" style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box' }} />
                <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '6px', display: 'block' }}>{t('tables.areaCharge')}</label>
                <select value={newFloor.areaChargeType} onChange={e => setNewFloor(p => ({ ...p, areaChargeType: e.target.value }))} style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '12px', outline: 'none' }}>
                  <option value="none">{t('tables.chargeNone')}</option>
                  <option value="percentage">{t('tables.chargePercentage')}</option>
                  <option value="flat">{t('tables.chargeFlat')}</option>
                </select>
                {newFloor.areaChargeType !== 'none' && (
                  <input type="number" value={newFloor.areaChargeValue} onChange={e => setNewFloor(p => ({ ...p, areaChargeValue: e.target.value }))} placeholder={newFloor.areaChargeType === 'percentage' ? 'e.g. 10' : 'e.g. 50'} style={{ width: '100%', padding: '12px 14px', borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box' }} />
                )}
                <button onClick={showEditFloor ? editFloor : addFloor} disabled={actionLoading || !newFloor.name.trim()} style={{
                  width: '100%', padding: '14px', borderRadius: '12px', border: 'none', fontWeight: '600', fontSize: '15px', cursor: 'pointer', marginTop: '8px',
                  background: newFloor.name.trim() && !actionLoading ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#e2e8f0',
                  color: newFloor.name.trim() && !actionLoading ? 'white' : '#9ca3af',
                  opacity: actionLoading ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                }}>{actionLoading ? <><FaSpinner size={14} className="animate-spin" /> {showEditFloor ? t('tables.updating') : t('tables.adding')}</> : (showEditFloor ? t('tables.updateFloor') : t('tables.addFloor'))}</button>
              </>)}

              {/* Floor Order tab */}
              {floorModalTab === 'order' && (<>
                <p style={{ fontSize: '13px', color: '#6b7280', marginTop: 0, marginBottom: '16px' }}>{t('tables.floorOrderDesc')}</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '20px' }}>
                  {floorOrderList.map((floor, index) => (
                    <div key={floor.id} style={{
                      display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px',
                      backgroundColor: floor.id === editingFloor?.id ? '#fef2f2' : '#f8fafc',
                      border: floor.id === editingFloor?.id ? '1px solid #fca5a5' : '1px solid #e2e8f0',
                      borderRadius: '10px',
                    }}>
                      <span style={{ fontSize: '13px', fontWeight: '700', color: '#9ca3af', minWidth: '20px' }}>{index + 1}</span>
                      <span style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', flex: 1 }}>{floor.name}</span>
                      <button onClick={() => moveFloorOrder(index, -1)} disabled={index === 0} style={{
                        width: '28px', height: '28px', borderRadius: '6px', border: 'none', cursor: index === 0 ? 'default' : 'pointer',
                        backgroundColor: index === 0 ? '#f1f5f9' : '#e0f2fe', color: index === 0 ? '#d1d5db' : '#0284c7',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}><FaArrowUp size={10} /></button>
                      <button onClick={() => moveFloorOrder(index, 1)} disabled={index === floorOrderList.length - 1} style={{
                        width: '28px', height: '28px', borderRadius: '6px', border: 'none', cursor: index === floorOrderList.length - 1 ? 'default' : 'pointer',
                        backgroundColor: index === floorOrderList.length - 1 ? '#f1f5f9' : '#e0f2fe', color: index === floorOrderList.length - 1 ? '#d1d5db' : '#0284c7',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}><FaArrowDown size={10} /></button>
                    </div>
                  ))}
                </div>
                <button onClick={saveFloorOrder} disabled={savingFloorOrder} style={{
                  width: '100%', padding: '14px', borderRadius: '12px', border: 'none', fontWeight: '600', fontSize: '15px', cursor: 'pointer',
                  background: !savingFloorOrder ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#e2e8f0',
                  color: !savingFloorOrder ? 'white' : '#9ca3af',
                  opacity: savingFloorOrder ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                }}>{savingFloorOrder ? <><FaSpinner size={14} className="animate-spin" /> {t('tables.saving')}</> : t('tables.saveOrder')}</button>
              </>)}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ─── REARRANGE TABLES MODAL (drag-drop, within one floor) ─── */}
      {showRearrange && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setShowRearrange(false)}>
          <div style={{ backgroundColor: 'white', borderRadius: '20px', boxShadow: '0 24px 48px rgba(0,0,0,0.12)', width: '100%', maxWidth: '440px', maxHeight: '85vh', display: 'flex', flexDirection: 'column' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '24px 24px 12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
                <h3 style={{ fontSize: '18px', fontWeight: '700', color: '#1f2937', margin: 0 }}>Rearrange Tables</h3>
                <button onClick={() => setShowRearrange(false)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>
              {floors.length > 1 && (
                <select value={rearrangeFloorId || ''} onChange={e => pickRearrangeFloor(e.target.value)} style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '14px', backgroundColor: '#f8fafc', marginBottom: '10px', outline: 'none' }}>
                  {floors.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                </select>
              )}
              <p style={{ fontSize: '12.5px', color: '#6b7280', margin: '0 0 4px 0' }}>
                Drag tables to set their order. This order is saved and shown the same way for everyone in this restaurant.
              </p>
            </div>
            <div style={{ padding: '0 24px', overflowY: 'auto', flex: 1 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', paddingBottom: '8px' }}>
                {rearrangeList.length === 0 && (
                  <div style={{ fontSize: '13px', color: '#9ca3af', textAlign: 'center', padding: '20px 0' }}>No tables on this floor.</div>
                )}
                {rearrangeList.map((tbl, index) => (
                  <div
                    key={tbl.id}
                    draggable
                    onDragStart={() => setDragIndex(index)}
                    onDragOver={e => e.preventDefault()}
                    onDrop={() => handleRearrangeDrop(index)}
                    onDragEnd={() => setDragIndex(null)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 12px',
                      backgroundColor: dragIndex === index ? '#fef3c7' : '#f8fafc',
                      border: dragIndex === index ? '1px solid #f59e0b' : '1px solid #e2e8f0',
                      borderRadius: '10px', cursor: 'grab', userSelect: 'none',
                    }}
                  >
                    <FaGripVertical size={13} color="#cbd5e1" />
                    <span style={{ fontSize: '13px', fontWeight: '700', color: '#9ca3af', minWidth: '20px' }}>{index + 1}</span>
                    <span style={{ fontSize: '14px', fontWeight: '600', color: '#1f2937', flex: 1 }}>{tbl.name}</span>
                  </div>
                ))}
              </div>
            </div>
            <div style={{ padding: '12px 24px 24px' }}>
              <button onClick={saveRearrange} disabled={savingRearrange || rearrangeList.length === 0} style={{
                width: '100%', padding: '14px', borderRadius: '12px', border: 'none', fontWeight: '600', fontSize: '15px', cursor: (savingRearrange || rearrangeList.length === 0) ? 'default' : 'pointer',
                background: (!savingRearrange && rearrangeList.length > 0) ? 'linear-gradient(135deg, #f59e0b, #d97706)' : '#e2e8f0',
                color: (!savingRearrange && rearrangeList.length > 0) ? 'white' : '#9ca3af',
                opacity: savingRearrange ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
              }}>{savingRearrange ? <><FaSpinner size={14} className="animate-spin" /> Saving...</> : 'Save Order'}</button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ─── BOOKING MODAL (2-step wizard: When & Table → Guest) ─── */}
      {showBookingForm && (() => {
        // Build booking conflict + day-booking maps (per table). A booking can hold several tables,
        // so index by each of its tableIds.
        const bookingConflicts = {};
        const dayBookingsPerTable = {};
        bookingsForDate.forEach(b => {
          if (b.status === 'cancelled' || b.status === 'no-show') return;
          const ids = (b.tableIds && b.tableIds.length) ? b.tableIds : (b.tableId ? [b.tableId] : []);
          ids.forEach(id => {
            (dayBookingsPerTable[id] = dayBookingsPerTable[id] || []).push(b);
            if (bookingData.bookingTime && b.bookingTime === bookingData.bookingTime) {
              (bookingConflicts[id] = bookingConflicts[id] || []).push(b);
            }
          });
        });
        // Any selected table already booked at this exact slot → soft warning (hard block is the server 409 toast).
        const hasTimeConflict = reserveTableIds.some(id => (bookingConflicts[id]?.length > 0));

        return createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(6px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => { setShowBookingForm(false); setBookingStep(1); }}>
          <div style={{
            backgroundColor: 'white', borderRadius: '24px', boxShadow: '0 24px 80px rgba(0,0,0,0.18)',
            width: '100%', maxWidth: '680px', maxHeight: '90vh', overflow: 'hidden', display: 'flex', flexDirection: 'column',
          }} onClick={e => e.stopPropagation()}>

            {/* Colorful header */}
            <div style={{
              background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
              padding: '20px 24px 16px', color: 'white', position: 'relative',
            }}>
              <button onClick={() => { setShowBookingForm(false); setBookingStep(1); }} style={{
                position: 'absolute', top: '16px', right: '16px', width: '32px', height: '32px', borderRadius: '50%',
                border: 'none', backgroundColor: 'rgba(255,255,255,0.2)', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}><FaTimes size={12} color="white" /></button>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '14px' }}>
                <div style={{ width: '36px', height: '36px', borderRadius: '12px', backgroundColor: 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FaCalendarAlt size={16} />
                </div>
                <div>
                  <h3 style={{ fontSize: '18px', fontWeight: '700', margin: 0 }}>{t('tables.reserveTable')}</h3>
                  <p style={{ fontSize: '12px', opacity: 0.8, margin: '2px 0 0' }}>
                    {bookingData.bookingDate && bookingData.bookingTime
                      ? `${formatDate(bookingData.bookingDate)} at ${bookingData.bookingTime}`
                      : t('tables.choosePreferredTime')}
                  </p>
                </div>
              </div>
              {/* Step indicator — max 2 steps: When & Table, then Guest */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                {[
                  { n: 1, label: t('tables.whenAndTable') || 'When & Table', icon: FaCalendarAlt },
                  { n: 2, label: t('tables.who') || 'Guest', icon: FaUser },
                ].map(({ n, label, icon: Icon }) => (
                  <div key={n} style={{ display: 'flex', alignItems: 'center', gap: '4px', flex: n < 2 ? 1 : 'none' }}>
                    <div style={{
                      width: '26px', height: '26px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '10px', fontWeight: '700',
                      backgroundColor: bookingStep > n ? 'rgba(34,197,94,0.9)' : bookingStep === n ? 'white' : 'rgba(255,255,255,0.2)',
                      color: bookingStep === n ? '#ef4444' : 'white',
                    }}>{bookingStep > n ? <FaCheck size={9} /> : <Icon size={9} />}</div>
                    <span style={{ fontSize: '11px', fontWeight: 600, opacity: bookingStep === n ? 1 : 0.6 }}>{label}</span>
                    {n < 2 && <div style={{ flex: 1, height: '2px', backgroundColor: bookingStep > n ? 'rgba(34,197,94,0.6)' : 'rgba(255,255,255,0.2)', borderRadius: '1px' }} />}
                  </div>
                ))}
              </div>
            </div>

            {/* Step content */}
            <div style={{ padding: '20px 24px', flex: 1, overflow: 'auto' }}>
              {bookingStep === 1 && (
                <>
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaCalendarAlt size={11} color="#ef4444" /> {t('tables.pickDate')}
                  </label>
                  <input type="date" value={bookingData.bookingDate} onChange={e => setBookingData(p => ({ ...p, bookingDate: e.target.value }))} style={{
                    width: '100%', padding: '14px 16px', borderRadius: '14px', border: '2px solid #e2e8f0', fontSize: '15px',
                    backgroundColor: '#fafbfc', marginBottom: '20px', outline: 'none', boxSizing: 'border-box',
                    transition: 'border-color 0.2s',
                  }} onFocus={e => e.target.style.borderColor = '#ef4444'} onBlur={e => e.target.style.borderColor = '#e2e8f0'} />

                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaClock size={11} color="#ef4444" /> {t('tables.chooseTime')}
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '8px', maxHeight: '260px', overflowY: 'auto', padding: '2px' }}>
                    {(availableTimeSlots.length > 0 ? availableTimeSlots : generateTimeSlots()).map(slot => {
                      const isActive = bookingData.bookingTime === slot.value;
                      return (
                        <button key={slot.value} onClick={() => { setBookingData(p => ({ ...p, bookingTime: slot.value })); setSelectedTimeSlot(slot.value); }} style={{
                          padding: '10px 4px', borderRadius: '12px', fontSize: '12px', fontWeight: '600', cursor: 'pointer', textAlign: 'center',
                          border: isActive ? '2px solid #ef4444' : '1.5px solid #e8ecf0',
                          backgroundColor: isActive ? '#ef4444' : 'white',
                          color: isActive ? 'white' : '#374151',
                          transition: 'all 0.15s',
                          boxShadow: isActive ? '0 2px 8px rgba(239,68,68,0.3)' : 'none',
                        }}>{slot.display}</button>
                      );
                    })}
                  </div>

                  {/* Tables — pick one or more, conflict-aware. End time is auto-set from the
                      restaurant's turn time, so no separate end-time field is needed. */}
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', margin: '20px 0 10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaChair size={11} color="#ef4444" /> {t('tables.pickTable') || 'Tables'} ({reserveTableIds.length} {t('tables.selected') || 'selected'})
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '10px', maxHeight: '250px', overflowY: 'auto', padding: '4px' }}>
                    {allTables.map(table => {
                      const sel = reserveTableIds.includes(table.id);
                      const tblConflicts = bookingConflicts[table.id] || [];
                      const tblDayBookings = dayBookingsPerTable[table.id] || [];
                      const hasConflict = tblConflicts.length > 0;
                      const hasDayBookings = tblDayBookings.length > 0;
                      const cardBg = sel ? '#fef2f2' : hasConflict ? '#fffbeb' : hasDayBookings ? '#eff6ff' : '#f0fdf4';
                      const cardBorder = sel ? '#ef4444' : hasConflict ? '#fbbf24' : hasDayBookings ? '#93c5fd' : '#86efac';
                      return (
                        <button key={table.id} type="button" onClick={() => setReserveTableIds(prev => sel ? prev.filter(x => x !== table.id) : [...prev, table.id])} style={{
                          padding: '12px 8px 10px', borderRadius: '14px', textAlign: 'center', cursor: 'pointer', position: 'relative',
                          border: `2px solid ${cardBorder}`, background: cardBg, transition: 'all 0.15s',
                          boxShadow: sel ? '0 4px 14px rgba(239,68,68,0.18)' : '0 1px 3px rgba(0,0,0,0.04)',
                        }}>
                          {sel && (
                            <div style={{ position: 'absolute', top: '-7px', left: '-7px', width: '22px', height: '22px', borderRadius: '50%', background: '#ef4444', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '2.5px solid white', boxShadow: '0 2px 6px rgba(239,68,68,0.3)' }}>
                              <FaCheck size={9} />
                            </div>
                          )}
                          <div style={{ fontSize: '18px', fontWeight: 800, color: sel ? '#dc2626' : '#1f2937', lineHeight: 1 }}>{tableLabel(table)}</div>
                          <div style={{ fontSize: '11px', color: '#6b7280', marginTop: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                            <FaChair size={9} /> {table.capacity} {t('tables.seats').toLowerCase()}
                          </div>
                          {hasConflict ? (
                            <div style={{ fontSize: '9px', color: '#d97706', fontWeight: 700, marginTop: '5px', background: '#fef3c7', padding: '2px 6px', borderRadius: '6px', display: 'inline-block' }}>{t('tables.sameTime', { count: tblConflicts.length })}</div>
                          ) : hasDayBookings ? (
                            <div style={{ fontSize: '9px', color: '#2563eb', fontWeight: 600, marginTop: '5px', background: '#dbeafe', padding: '2px 6px', borderRadius: '6px', display: 'inline-block' }}>{tblDayBookings.length} {t('tables.booked') || 'booked'}</div>
                          ) : (
                            <div style={{ fontSize: '9px', color: '#16a34a', fontWeight: 600, marginTop: '5px' }}>{t('tables.free') || 'Free'}</div>
                          )}
                        </button>
                      );
                    })}
                  </div>
                  {/* Legend */}
                  <div style={{ display: 'flex', gap: '14px', marginTop: '14px', padding: '10px 14px', backgroundColor: '#f8fafc', borderRadius: '12px', fontSize: '11px', color: '#6b7280', flexWrap: 'wrap' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}><div style={{ width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#f0fdf4', border: '1.5px solid #86efac' }} /> {t('tables.free') || 'Free'}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}><div style={{ width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#eff6ff', border: '1.5px solid #93c5fd' }} /> {t('tables.booked') || 'Booked'}</span>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '5px' }}><div style={{ width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#fffbeb', border: '1.5px solid #fbbf24' }} /> {t('tables.timeConflictShort') || 'Time conflict'}</span>
                  </div>
                </>
              )}

              {bookingStep === 2 && (
                <>
                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaUser size={11} color="#ef4444" /> {t('tables.guestName')}
                  </label>
                  <input value={bookingData.customerName} onChange={e => setBookingData(p => ({ ...p, customerName: e.target.value }))} placeholder="e.g. Rahul Sharma" style={{
                    width: '100%', padding: '14px 16px', borderRadius: '14px', border: '2px solid #e2e8f0', fontSize: '15px',
                    backgroundColor: '#fafbfc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box',
                  }} onFocus={e => e.target.style.borderColor = '#ef4444'} onBlur={e => e.target.style.borderColor = '#e2e8f0'} />

                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaPhoneAlt size={10} color="#ef4444" /> {t('tables.phone')}
                  </label>
                  <input value={bookingData.customerPhone} onChange={e => setBookingData(p => ({ ...p, customerPhone: e.target.value }))} placeholder="+91 98765 43210" style={{
                    width: '100%', padding: '14px 16px', borderRadius: '14px', border: '2px solid #e2e8f0', fontSize: '15px',
                    backgroundColor: '#fafbfc', marginBottom: '16px', outline: 'none', boxSizing: 'border-box',
                  }} onFocus={e => e.target.style.borderColor = '#ef4444'} onBlur={e => e.target.style.borderColor = '#e2e8f0'} />

                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaUsers size={11} color="#ef4444" /> {t('tables.partySize')}
                  </label>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
                    {[1, 2, 3, 4, 5, 6, 7, 8].map(n => {
                      const isActive = bookingData.partySize === n;
                      return (
                        <button key={n} onClick={() => setBookingData(p => ({ ...p, partySize: n }))} style={{
                          width: '44px', height: '44px', borderRadius: '12px',
                          border: isActive ? '2px solid #ef4444' : '1.5px solid #e8ecf0',
                          backgroundColor: isActive ? '#ef4444' : 'white',
                          color: isActive ? 'white' : '#374151',
                          fontWeight: '700', fontSize: '15px', cursor: 'pointer',
                          boxShadow: isActive ? '0 2px 8px rgba(239,68,68,0.3)' : 'none',
                          transition: 'all 0.15s',
                        }}>{n}</button>
                      );
                    })}
                  </div>

                  <label style={{ fontSize: '13px', fontWeight: '600', color: '#374151', marginBottom: '8px', display: 'block' }}>{t('tables.specialRequests')}</label>
                  <textarea value={bookingData.notes} onChange={e => setBookingData(p => ({ ...p, notes: e.target.value }))} placeholder="Birthday, high chair, window seat..." rows={2} style={{
                    width: '100%', padding: '14px 16px', borderRadius: '14px', border: '2px solid #e2e8f0', fontSize: '14px',
                    backgroundColor: '#fafbfc', outline: 'none', resize: 'none', fontFamily: 'inherit', boxSizing: 'border-box',
                  }} onFocus={e => e.target.style.borderColor = '#ef4444'} onBlur={e => e.target.style.borderColor = '#e2e8f0'} />
                </>
              )}

            </div>

            {/* Footer */}
            <div style={{ padding: '16px 24px', borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fafbfc' }}>
              {bookingStep > 1 ? (
                <button onClick={() => setBookingStep(s => s - 1)} style={{
                  padding: '11px 22px', borderRadius: '12px', border: '1.5px solid #e2e8f0', backgroundColor: 'white',
                  fontSize: '14px', fontWeight: '600', color: '#6b7280', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', gap: '6px',
                }}>
                  <FaChevronLeft size={10} /> Back
                </button>
              ) : <div />}
              {bookingStep < 2 ? (() => {
                const step1Ready = !!bookingData.bookingDate && !!bookingData.bookingTime && reserveTableIds.length > 0;
                return (
                  <button onClick={() => { if (step1Ready) setBookingStep(2); }} disabled={!step1Ready} style={{
                    padding: '11px 28px', borderRadius: '12px', border: 'none', fontSize: '14px', fontWeight: '600', cursor: step1Ready ? 'pointer' : 'not-allowed',
                    background: step1Ready ? 'linear-gradient(135deg, #ef4444, #dc2626)' : '#e2e8f0',
                    color: step1Ready ? 'white' : '#9ca3af',
                    display: 'flex', alignItems: 'center', gap: '6px',
                    boxShadow: step1Ready ? '0 4px 12px rgba(239,68,68,0.3)' : 'none',
                  }}>
                    {t('tables.next') || 'Next'} <FaChevronRight size={10} />
                  </button>
                );
              })() : (
                <button onClick={createBooking} disabled={!reserveTableIds.length || !bookingData.customerName.trim() || bookingSubmitting} style={{
                  padding: '11px 28px', borderRadius: '12px', border: 'none', fontSize: '14px', fontWeight: '700', cursor: bookingSubmitting ? 'wait' : 'pointer',
                  background: reserveTableIds.length && bookingData.customerName.trim()
                    ? (hasTimeConflict ? 'linear-gradient(135deg, #f59e0b, #d97706)' : 'linear-gradient(135deg, #22c55e, #16a34a)')
                    : '#e2e8f0',
                  color: reserveTableIds.length && bookingData.customerName.trim() ? 'white' : '#9ca3af',
                  display: 'flex', alignItems: 'center', gap: '6px',
                  boxShadow: reserveTableIds.length && bookingData.customerName.trim()
                    ? (hasTimeConflict ? '0 4px 12px rgba(245,158,11,0.3)' : '0 4px 12px rgba(34,197,94,0.3)') : 'none',
                  opacity: bookingSubmitting ? 0.7 : 1,
                }}>
                  {bookingSubmitting ? (
                    <><div style={{ width: '14px', height: '14px', border: '2px solid rgba(255,255,255,0.3)', borderTop: '2px solid white', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} /> {t('tables.reserving') || 'Reserving...'}</>
                  ) : (
                    <><FaCheck size={11} /> {hasTimeConflict ? (t('tables.bookAnyway') || 'Book Anyway') : (t('tables.confirmBooking') || 'Confirm Booking')}</>
                  )}
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
        );
      })()}

      {/* Action loading overlay */}
      {actionLoading && !showAddModal && !showAddFloor && !showEditFloor && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(255,255,255,0.5)', backdropFilter: 'blur(2px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ backgroundColor: 'white', borderRadius: '16px', padding: '20px 32px', boxShadow: '0 8px 32px rgba(0,0,0,0.12)', display: 'flex', alignItems: 'center', gap: '12px' }}>
            <FaSpinner size={18} className="animate-spin" color="#ef4444" />
            <span style={{ fontSize: '14px', fontWeight: '600', color: '#374151' }}>Updating...</span>
          </div>
        </div>
      )}

      {showQRModal && selectedRestaurant && (
        <TableQRCodesModal
          isOpen={showQRModal}
          onClose={() => setShowQRModal(false)}
          floors={floors}
          restaurant={selectedRestaurant}
          onTablesChanged={() => loadFloorsAndTables(selectedRestaurant.id, true)}
        />
      )}

      {/* Turn-Time & Covers analytics panel */}
      {showTurnTimes && (() => {
        const fmtMin = (m) => (m == null || m <= 0) ? '—' : (m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${Math.round(m)}m`);
        const fmtHour = (h) => (h == null) ? '—' : `${((h % 12) || 12)}${h < 12 ? 'am' : 'pm'}`;
        const d = turnTimeData;
        const stat = (label, value, color) => (
          <div style={{ flex: '1 1 140px', minWidth: '130px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px' }}>
            <div style={{ fontSize: '22px', fontWeight: '800', color: color || '#0f172a', lineHeight: 1.1 }}>{value}</div>
            <div style={{ fontSize: '12px', color: '#64748b', marginTop: '4px', fontWeight: '600' }}>{label}</div>
          </div>
        );
        return (
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => setShowTurnTimes(false)}>
            <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '680px', maxHeight: '90vh', overflow: 'auto', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
              {/* Header */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #f1f5f9', position: 'sticky', top: 0, background: 'white', zIndex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'linear-gradient(135deg, #0ea5e9, #0284c7)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaClock size={16} color="white" /></div>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>Turn Times & Covers</div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>{(selectedDate instanceof Date ? selectedDate : new Date(selectedDate)).toLocaleDateString()}</div>
                  </div>
                </div>
                <button onClick={() => setShowTurnTimes(false)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>

              <div style={{ padding: '18px 20px' }}>
                {turnTimeLoading ? (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '40px', color: '#64748b' }}>
                    <FaSpinner className="animate-spin" size={18} /> Loading analytics…
                  </div>
                ) : turnTimeError ? (
                  <div style={{ padding: '30px', textAlign: 'center', color: '#dc2626', fontSize: '14px' }}>{turnTimeError}</div>
                ) : !d || d.completedOrders === 0 ? (
                  <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: '14px' }}>No completed orders for this date yet.</div>
                ) : (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '18px' }}>
                      {stat('Avg turn time', fmtMin(d.avgTurnMinutes), '#0284c7')}
                      {stat('Median turn', fmtMin(d.medianTurnMinutes))}
                      {stat('Total covers', d.totalCovers)}
                      {stat('Covers / hour', d.coversPerHour)}
                      {stat('Turns / table', d.turnsPerTable)}
                      {stat('Tables used', d.tablesUsed)}
                      {stat('Completed orders', d.completedOrders)}
                      {stat('Busiest hour', fmtHour(d.peakHour), '#7c3aed')}
                    </div>

                    {d.perTable && d.perTable.length > 0 && (
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: '700', color: '#334155', marginBottom: '8px' }}>Per-table breakdown</div>
                        <div style={{ border: '1px solid #e2e8f0', borderRadius: '12px', overflow: 'hidden' }}>
                          <div style={{ display: 'flex', padding: '8px 12px', background: '#f8fafc', fontSize: '11px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                            <div style={{ flex: 2 }}>Table</div>
                            <div style={{ flex: 1, textAlign: 'right' }}>Orders</div>
                            <div style={{ flex: 1, textAlign: 'right' }}>Covers</div>
                            <div style={{ flex: 1.4, textAlign: 'right' }}>Avg turn</div>
                            <div style={{ flex: 1.4, textAlign: 'right' }}>Revenue</div>
                          </div>
                          {d.perTable.map((t2, i) => (
                            <div key={t2.table} style={{ display: 'flex', padding: '9px 12px', fontSize: '13px', color: '#0f172a', borderTop: i === 0 ? 'none' : '1px solid #f1f5f9', alignItems: 'center' }}>
                              <div style={{ flex: 2, fontWeight: '600' }}>{t2.table}</div>
                              <div style={{ flex: 1, textAlign: 'right' }}>{t2.orders}</div>
                              <div style={{ flex: 1, textAlign: 'right' }}>{t2.covers}</div>
                              <div style={{ flex: 1.4, textAlign: 'right' }}>{fmtMin(t2.avgTurnMinutes)}</div>
                              <div style={{ flex: 1.4, textAlign: 'right', fontWeight: '600' }}>{formatCurrency ? formatCurrency(t2.revenue) : t2.revenue}</div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Merge Tables modal */}
      {showMergeBillsModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 }} onClick={() => setShowMergeBillsModal(false)}>
          <div style={{ background: 'white', borderRadius: 18, width: 'min(94vw, 460px)', maxHeight: '86vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '18px 22px', borderBottom: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: '#eef2ff', display: 'grid', placeItems: 'center' }}><FaLayerGroup color="#4f46e5" /></div>
              <div>
                <div style={{ fontWeight: 800, fontSize: 16, color: '#111827' }}>Merge Bills</div>
                <div style={{ fontSize: 12, color: '#6b7280' }}>Combine occupied tables into one bill. The first you pick is the primary.</div>
              </div>
            </div>
            <div style={{ padding: '14px 22px', overflowY: 'auto', flex: 1 }}>
              {(() => {
                const occupied = allTables.filter(t => t.currentOrderId && (t.status === 'occupied' || t.status === 'serving'));
                if (occupied.length < 2) return <div style={{ color: '#6b7280', fontSize: 13, textAlign: 'center', padding: '24px 0' }}>Need at least two occupied tables to merge their bills.</div>;
                return occupied.map((tb) => {
                  const sel = selectedBillTableIds.includes(tb.id);
                  const order = selectedBillTableIds.indexOf(tb.id);
                  return (
                    <button key={tb.id} type="button" onClick={() => setSelectedBillTableIds(prev => sel ? prev.filter(x => x !== tb.id) : [...prev, tb.id])} style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', marginBottom: 8,
                      borderRadius: 12, border: sel ? '2px solid #4f46e5' : '1.5px solid #e5e7eb', background: sel ? '#eef2ff' : 'white', cursor: 'pointer', textAlign: 'left',
                    }}>
                      <div style={{ width: 22, height: 22, borderRadius: 6, border: sel ? 'none' : '1.5px solid #cbd5e1', background: sel ? '#4f46e5' : 'white', color: 'white', display: 'grid', placeItems: 'center', fontSize: 11, fontWeight: 800 }}>{sel ? (order + 1) : ''}</div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontWeight: 700, fontSize: 14, color: '#111827' }}>Table {tb.name || tb.number}</div>
                        <div style={{ fontSize: 11.5, color: sel && order === 0 ? '#4f46e5' : '#6b7280', fontWeight: sel && order === 0 ? 700 : 400 }}>{sel && order === 0 ? 'Primary bill' : 'Occupied'}</div>
                      </div>
                    </button>
                  );
                });
              })()}
            </div>
            <div style={{ padding: '14px 22px', borderTop: '1px solid #f1f5f9', display: 'flex', gap: 10 }}>
              <button onClick={() => setShowMergeBillsModal(false)} style={{ flex: 1, padding: '12px', borderRadius: 10, border: '1.5px solid #e5e7eb', background: 'white', color: '#374151', fontWeight: 700, cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleMergeBills} disabled={selectedBillTableIds.length < 2 || mergingBills} style={{ flex: 2, padding: '12px', borderRadius: 10, border: 'none', background: selectedBillTableIds.length < 2 ? '#c7d2fe' : 'linear-gradient(135deg,#6366f1,#4f46e5)', color: 'white', fontWeight: 800, cursor: selectedBillTableIds.length < 2 ? 'not-allowed' : 'pointer' }}>
                {mergingBills ? 'Merging…' : `Merge ${selectedBillTableIds.length || ''} bills`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showMergeModal && (() => {
        const allTbls = floors.flatMap(f => (f.tables || []).map(t => ({ ...t, _floorName: f.name })));
        return createPortal((
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => !mergeSaving && setShowMergeModal(false)}>
            <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '520px', maxHeight: '88vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'linear-gradient(135deg, #14b8a6, #0d9488)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaLayerGroup size={16} color="white" /></div>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>Merge Tables</div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>First selected table becomes the primary (holds the bill)</div>
                  </div>
                </div>
                <button onClick={() => !mergeSaving && setShowMergeModal(false)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>

              <div style={{ padding: '12px 16px', overflowY: 'auto', flex: 1 }}>
                {allTbls.map(tb => {
                  const isMerged = !!tb.mergeGroupId;
                  const selIdx = mergeSelection.indexOf(tb.id);
                  const isSelected = selIdx !== -1;
                  const isPrimary = selIdx === 0;
                  const sInfo = getTableStatusInfo(tb.status);
                  return (
                    <button key={tb.id} type="button" disabled={isMerged} onClick={() => toggleMergeSelect(tb.id)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', padding: '10px 12px', marginBottom: '6px', borderRadius: '10px', textAlign: 'left', cursor: isMerged ? 'not-allowed' : 'pointer', opacity: isMerged ? 0.5 : 1, border: `1.5px solid ${isSelected ? '#0d9488' : '#e2e8f0'}`, background: isSelected ? '#f0fdfa' : 'white' }}>
                      <div style={{ width: '20px', height: '20px', borderRadius: '6px', border: `2px solid ${isSelected ? '#0d9488' : '#cbd5e1'}`, background: isSelected ? '#0d9488' : 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        {isSelected && <FaCheck size={11} color="white" />}
                      </div>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {tb.name}
                          {isPrimary && <span style={{ fontSize: '10px', fontWeight: 700, color: '#0d9488', background: '#ccfbf1', padding: '1px 6px', borderRadius: '6px' }}>PRIMARY</span>}
                        </div>
                        <div style={{ fontSize: '11px', color: '#94a3b8' }}>{tb._floorName} · {tb.capacity || '-'} seats</div>
                      </div>
                      <span style={{ fontSize: '11px', fontWeight: 700, color: sInfo.text, background: sInfo.bg, padding: '2px 8px', borderRadius: '6px' }}>
                        {isMerged ? 'Merged' : sInfo.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div style={{ padding: '14px 20px', borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                <div style={{ fontSize: '12px', color: '#64748b' }}>{mergeSelection.length} selected{mergeSelection.length >= 2 ? ' · only free tables can join' : ''}</div>
                <button onClick={confirmMerge} disabled={mergeSelection.length < 2 || mergeSaving} style={{ padding: '9px 20px', borderRadius: '10px', border: 'none', color: 'white', fontSize: '14px', fontWeight: 700, cursor: mergeSelection.length < 2 || mergeSaving ? 'not-allowed' : 'pointer', opacity: mergeSelection.length < 2 || mergeSaving ? 0.5 : 1, background: 'linear-gradient(135deg, #14b8a6, #0d9488)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  {mergeSaving ? <FaSpinner size={13} className="animate-spin" /> : <FaLayerGroup size={13} />} Merge
                </button>
              </div>
            </div>
          </div>
        ), document.body);
      })()}

      {/* Un-merge confirm */}
      {unmergeConfirm && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10003, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => !mergeSaving && setUnmergeConfirm(null)}>
          <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '380px', padding: '22px', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', marginBottom: '8px' }}>Un-merge {unmergeConfirm.name}?</div>
            <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '20px' }}>This splits the group back into separate tables. Orders are not affected.</div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button onClick={() => setUnmergeConfirm(null)} disabled={mergeSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: '1px solid #e2e8f0', background: 'white', color: '#475569', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
              <button onClick={confirmUnmerge} disabled={mergeSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg, #0ea5e9, #0284c7)', color: 'white', fontSize: '14px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                {mergeSaving ? <FaSpinner size={13} className="animate-spin" /> : null} Un-merge
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Split table into sub-tables modal */}
      {splitModalTable && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10003, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => !splitSaving && setSplitModalTable(null)}>
          <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '420px', padding: '22px', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '6px' }}>
              <div style={{ width: '34px', height: '34px', borderRadius: '10px', background: '#f3e8ff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaColumns size={15} color="#7c3aed" /></div>
              <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>{t('tables.splitTable') || 'Split table'} {splitModalTable.name}</div>
            </div>
            <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '16px' }}>{t('tables.splitHint') || 'Divide this table into separate sub-tables, each with its own order and bill.'}</div>
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#374151', marginBottom: '8px' }}>{t('tables.numberOfSubTables') || 'Number of sub-tables'}</div>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }}>
              {[2, 3, 4, 5, 6].map(n => (
                <button key={n} onClick={() => setSplitCount(n)} style={{
                  width: '44px', height: '44px', borderRadius: '10px', cursor: 'pointer', fontWeight: 800, fontSize: '15px',
                  border: `1.5px solid ${splitCount === n ? '#7c3aed' : '#e2e8f0'}`,
                  background: splitCount === n ? '#f5f3ff' : 'white', color: splitCount === n ? '#5b21b6' : '#475569',
                }}>{n}</button>
              ))}
            </div>
            <div style={{ background: '#faf5ff', border: '1px dashed #c4b5fd', borderRadius: '10px', padding: '10px 12px', marginBottom: '20px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {Array.from({ length: splitCount }, (_, i) => (
                <span key={i} style={{ fontSize: '12px', fontWeight: 700, color: '#5b21b6', background: 'white', border: '1px solid #ddd6fe', padding: '3px 9px', borderRadius: '7px' }}>
                  {splitModalTable.name}{String.fromCharCode(65 + i)}
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button onClick={() => setSplitModalTable(null)} disabled={splitSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: '1px solid #e2e8f0', background: 'white', color: '#475569', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}>{t('common.cancel') || 'Cancel'}</button>
              <button onClick={confirmSplit} disabled={splitSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', color: 'white', fontSize: '14px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                {splitSaving ? <FaSpinner size={13} className="animate-spin" /> : <FaColumns size={12} />} {t('tables.split') || 'Split'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Un-split confirm */}
      {unsplitConfirm && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10003, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => !splitSaving && setUnsplitConfirm(null)}>
          <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '380px', padding: '22px', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a', marginBottom: '8px' }}>{t('tables.unsplit') || 'Un-split'} {unsplitConfirm.name}?</div>
            <div style={{ fontSize: '13px', color: '#64748b', marginBottom: '20px' }}>{t('tables.unsplitHint') || 'This removes the sub-tables and restores the single table. All sub-tables must be free (no running bill).'}</div>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'flex-end' }}>
              <button onClick={() => setUnsplitConfirm(null)} disabled={splitSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: '1px solid #e2e8f0', background: 'white', color: '#475569', fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}>{t('common.cancel') || 'Cancel'}</button>
              <button onClick={confirmUnsplit} disabled={splitSaving} style={{ padding: '9px 18px', borderRadius: '10px', border: 'none', background: 'linear-gradient(135deg, #8b5cf6, #7c3aed)', color: 'white', fontSize: '14px', fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '8px' }}>
                {splitSaving ? <FaSpinner size={13} className="animate-spin" /> : null} {t('tables.unsplit') || 'Un-split'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clean centered "table options" modal (replaces the cramped inline card dropdown) */}
      {actionsSheetTable && (() => {
        const tbl = actionsSheetTable;
        const st = isTodayDate ? todayStatusOf(tbl) : 'available';
        const parties = allTables.filter(x => x.isPartyTable && x.partyOfTableId === tbl.id).sort((a, b) => (a.partyLabel || '').localeCompare(b.partyLabel || ''));
        return (
          <TableActionsSheet
            table={tbl}
            status={st}
            posSettings={posSettings}
            canEditTable={canEditTable}
            canEditTableConfig={canEditTableConfig}
            waitersCount={waiters.length}
            parties={parties}
            t={t}
            onClose={() => setActionsSheetTable(null)}
            onTakeOrder={(x) => handleTableAction('take-order', x)}
            onViewOrder={(x) => handleTableAction('view-order', x)}
            onAddParty={(x) => handleAddParty(x)}
            onOpenParty={(pt) => {
              const pst = isToday ? todayStatusOf(pt) : 'available';
              handleTableAction(pst === 'available' ? 'take-order' : 'view-order', pt);
            }}
            onAssignServer={(x) => openAssignServer(x)}
            onTransfer={(x) => openTransfer(x)}
            onBook={(x) => {
              setSelectedTable(x);
              setReserveTableIds([x.id]); // pre-select the tapped table
              setBookingData(prev => ({ ...prev, bookingDate: selectedDate, partySize: Math.min(x.capacity, prev.partySize || 2) }));
              setBookingFromHeader(false);
              setShowBookingForm(true);
            }}
            onEdit={(x) => openEditTable(x)}
            onSplit={(x) => openSplitTable(x)}
            onUnmerge={(x) => setUnmergeConfirm({ primaryTableId: x.mergePrimary ? x.id : x.mergedInto, name: x.mergePrimary ? x.name : (x.mergedIntoName || x.name) })}
            onMoveOrder={(x) => handleTableAction('move-order', x)}
            onSetCleaning={(x) => handleTableAction('cleaning', x)}
            onSetOutOfService={(x) => handleTableAction('out-of-service', x)}
            onMakeAvailable={(x) => handleTableAction('make-available', x)}
            onDelete={(x) => deleteTable(x.id)}
          />
        );
      })()}

      {/* Per-party "Checks" panel — Open / KOT / Bill for each check on the table */}
      {checksSheetTable && (() => {
        const base = checksSheetTable;
        const parties = allTables.filter(x => x.isPartyTable && x.partyOfTableId === base.id).sort((a, b) => (a.partyLabel || '').localeCompare(b.partyLabel || ''));
        const statusOf = (x) => isTodayDate ? todayStatusOf(x) : 'available';
        const openCheck = (x) => { setChecksSheetTable(null); handleTableAction(statusOf(x) === 'available' ? 'take-order' : 'view-order', x); };
        const billCheck = (x) => { setChecksSheetTable(null); setBillingModalTable(x); setBillingModalOpen(true); };
        return (
          <TableChecksSheet
            table={base}
            parties={parties}
            currencySymbol={selectedRestaurant?.currencySymbol || '₹'}
            nextPartyLabel={String.fromCharCode(66 + parties.length)}
            onClose={() => setChecksSheetTable(null)}
            onOpen={openCheck}
            onKOT={(x) => handlePrintKOT(x)}
            onBill={billCheck}
            onAddParty={(x) => { setChecksSheetTable(null); handleAddParty(x); }}
            onPrintAllKOT={() => {
              [base, ...parties].forEach(x => { if (x.currentOrderId) handlePrintKOT(x); });
            }}
          />
        );
      })()}

      {/* Assign Server picker */}
      {assignServerTable && (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10003, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => !assignSaving && setAssignServerTable(null)}>
          <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '420px', maxHeight: '82vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #f1f5f9' }}>
              <div>
                <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>{assignMode === 'transfer' ? 'Transfer to…' : 'Assign Server'}</div>
                <div style={{ fontSize: '12px', color: '#64748b' }}>{assignServerTable.name}{assignMode === 'transfer' ? ' · the running order and the table move to them' : (assignServerTable.currentOrderId ? ' · updates the running order' : '')}</div>
              </div>
              <button onClick={() => !assignSaving && setAssignServerTable(null)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
            </div>
            <div style={{ padding: '10px 14px', overflowY: 'auto', flex: 1 }}>
              {assignMode !== 'transfer' && assignServerTable.waiterId && (
                <button type="button" disabled={assignSaving} onClick={() => assignServer(null)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 12px', marginBottom: '6px', borderRadius: '10px', textAlign: 'left', cursor: 'pointer', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontWeight: 600, fontSize: '13px' }}>
                  <FaBan size={13} /> Unassign current server
                </button>
              )}
              {waiters.map(w => {
                const isCurrent = assignServerTable.waiterId === w.id;
                return (
                  <button key={w.id} type="button" disabled={assignSaving} onClick={() => assignServer(w)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 12px', marginBottom: '6px', borderRadius: '10px', textAlign: 'left', cursor: 'pointer', border: `1.5px solid ${isCurrent ? '#0d9488' : '#e2e8f0'}`, background: isCurrent ? '#f0fdfa' : 'white' }}>
                    <div style={{ width: '32px', height: '32px', borderRadius: '50%', background: 'linear-gradient(135deg, #14b8a6, #0d9488)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: '13px', flexShrink: 0 }}>
                      {(w.name || '?').charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a' }}>{w.name}</div>
                      <div style={{ fontSize: '11px', color: '#94a3b8', textTransform: 'capitalize' }}>{w.role || 'staff'}</div>
                    </div>
                    {isCurrent && <FaCheck size={13} color="#0d9488" />}
                  </button>
                );
              })}
              {waiters.length === 0 && <div style={{ padding: '24px', textAlign: 'center', color: '#94a3b8', fontSize: '13px' }}>No staff found.</div>}
            </div>
          </div>
        </div>
      )}

      {/* Walk-in Waitlist panel */}
      {showWaitlist && (() => {
        void nowTick; // referenced so the 30s tick re-renders these timers
        const waitMin = (createdAt) => {
          // createdAt may be a Firestore Timestamp, a JSON-serialized {_seconds}, an
          // ISO string, or null — handle all so we never render "NaNm".
          let t0;
          if (!createdAt) t0 = Date.now();
          else if (typeof createdAt.toDate === 'function') t0 = createdAt.toDate().getTime();
          else if (typeof createdAt === 'object' && createdAt._seconds != null) t0 = createdAt._seconds * 1000;
          else t0 = new Date(createdAt).getTime();
          if (isNaN(t0)) t0 = Date.now();
          return Math.max(0, Math.round((Date.now() - t0) / 60000));
        };
        // Tables free right now — so the host can seat / call a waiting party.
        const freeTables = floors.flatMap(f => (f.tables || [])
          .filter(t => (t.status || 'available') === 'available' && !t.mergedInto)
          .map(t => ({ ...t, _floorName: f.name, cap: Number((t.mergePrimary && t.mergedCapacity) ? t.mergedCapacity : t.capacity) || 0 })))
          .sort((a, b) => a.cap - b.cap);
        const fitsParty = (party) => freeTables.filter(t => t.cap >= (Number(party) || 1));
        return createPortal((
          <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }} onClick={() => setShowWaitlist(false)}>
            <div style={{ background: 'white', borderRadius: '16px', width: '100%', maxWidth: '560px', maxHeight: '90vh', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }} onClick={(e) => e.stopPropagation()}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '18px 20px', borderBottom: '1px solid #f1f5f9' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '36px', height: '36px', borderRadius: '10px', background: 'linear-gradient(135deg, #f97316, #ea580c)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaConciergeBell size={16} color="white" /></div>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: '800', color: '#0f172a' }}>Waitlist</div>
                    <div style={{ fontSize: '12px', color: '#64748b' }}>{waitlist.length} {waitlist.length === 1 ? 'party' : 'parties'} waiting</div>
                  </div>
                </div>
                <button onClick={() => setShowWaitlist(false)} style={{ width: '32px', height: '32px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FaTimes size={14} color="#6b7280" /></button>
              </div>

              {/* Add walk-in form */}
              <div style={{ padding: '14px 20px', borderBottom: '1px solid #f1f5f9', background: '#fafafa' }}>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <input value={waitlistForm.name} onChange={(e) => setWaitlistForm(f => ({ ...f, name: e.target.value }))} placeholder="Guest name" style={{ flex: '2 1 140px', padding: '9px 12px', border: '1px solid #e5e7eb', borderRadius: '9px', fontSize: '13px' }} />
                  <input value={waitlistForm.phone} onChange={(e) => setWaitlistForm(f => ({ ...f, phone: e.target.value }))} placeholder="Phone (for WhatsApp)" style={{ flex: '2 1 140px', padding: '9px 12px', border: '1px solid #e5e7eb', borderRadius: '9px', fontSize: '13px' }} />
                  <input type="number" min="1" value={waitlistForm.partySize} onChange={(e) => setWaitlistForm(f => ({ ...f, partySize: e.target.value }))} placeholder="Party" title="Party size" style={{ flex: '1 1 70px', width: '70px', padding: '9px 12px', border: '1px solid #e5e7eb', borderRadius: '9px', fontSize: '13px' }} />
                  <input type="number" min="0" value={waitlistForm.quotedWait} onChange={(e) => setWaitlistForm(f => ({ ...f, quotedWait: e.target.value }))} placeholder="Wait min" title="Quoted wait (min)" style={{ flex: '1 1 80px', width: '80px', padding: '9px 12px', border: '1px solid #e5e7eb', borderRadius: '9px', fontSize: '13px' }} />
                  <button onClick={addWaitlistEntry} disabled={waitlistSaving || !waitlistForm.name.trim()} style={{ flex: '0 0 auto', padding: '9px 16px', borderRadius: '9px', border: 'none', background: 'linear-gradient(135deg, #f97316, #ea580c)', color: 'white', fontSize: '13px', fontWeight: 700, cursor: waitlistSaving || !waitlistForm.name.trim() ? 'not-allowed' : 'pointer', opacity: waitlistSaving || !waitlistForm.name.trim() ? 0.5 : 1, display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <FaPlus size={11} /> Add
                  </button>
                </div>
              </div>

              {/* Tables free right now — clean summary; the per-party hint below names the exact table */}
              <div style={{ padding: '8px 20px', borderBottom: '1px solid #f1f5f9', background: freeTables.length ? '#f0fdf4' : '#fff7ed', display: 'flex', alignItems: 'center', gap: '8px' }}>
                <div style={{ width: '22px', height: '22px', borderRadius: '7px', background: freeTables.length ? '#dcfce7' : '#ffedd5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <FaChair size={11} color={freeTables.length ? '#16a34a' : '#ea580c'} />
                </div>
                <div style={{ fontSize: '13px', fontWeight: 700, color: freeTables.length ? '#166534' : '#c2410c' }}>
                  {freeTables.length === 0 ? 'No tables free — all occupied' : `${freeTables.length} table${freeTables.length === 1 ? '' : 's'} free now`}
                </div>
                {freeTables.length > 0 && (
                  <div style={{ fontSize: '11px', color: '#16a34a', marginLeft: 'auto' }}>smallest {freeTables[0].cap} seats</div>
                )}
              </div>

              {/* List */}
              <div style={{ padding: '10px 16px', overflowY: 'auto', flex: 1 }}>
                {waitlist.length === 0 ? (
                  <div style={{ padding: '40px', textAlign: 'center', color: '#94a3b8', fontSize: '14px' }}>No one is waiting. Add a walk-in above.</div>
                ) : waitlist.map(entry => {
                  const mins = waitMin(entry.createdAt);
                  const overdue = entry.quotedWait != null && mins > entry.quotedWait;
                  const seatable = fitsParty(entry.partySize);
                  return editWaitId === entry.id ? (
                    <div key={entry.id} style={{ padding: '11px 12px', marginBottom: '7px', borderRadius: '11px', border: '1.5px solid #fdba74', background: '#fff7ed' }}>
                      <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginBottom: '8px' }}>
                        <input value={editWaitForm.name} onChange={(e) => setEditWaitForm(fm => ({ ...fm, name: e.target.value }))} placeholder="Guest name" style={{ flex: '2 1 120px', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px' }} />
                        <input value={editWaitForm.phone} onChange={(e) => setEditWaitForm(fm => ({ ...fm, phone: e.target.value }))} placeholder="Phone" style={{ flex: '2 1 120px', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px' }} />
                        <input type="number" min="1" value={editWaitForm.partySize} onChange={(e) => setEditWaitForm(fm => ({ ...fm, partySize: e.target.value }))} title="Party size" style={{ width: '60px', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px' }} />
                        <input type="number" min="0" value={editWaitForm.quotedWait} onChange={(e) => setEditWaitForm(fm => ({ ...fm, quotedWait: e.target.value }))} placeholder="Wait" title="Quoted wait (min)" style={{ width: '70px', padding: '8px 10px', border: '1px solid #e5e7eb', borderRadius: '8px', fontSize: '13px' }} />
                      </div>
                      <div style={{ display: 'flex', gap: '6px', justifyContent: 'flex-end' }}>
                        <button onClick={() => setEditWaitId(null)} disabled={waitlistSaving} style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #e5e7eb', background: 'white', color: '#64748b', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
                        <button onClick={saveEditWait} disabled={waitlistSaving || !editWaitForm.name.trim()} style={{ padding: '7px 16px', borderRadius: '8px', border: 'none', background: 'linear-gradient(135deg, #f97316, #ea580c)', color: 'white', fontSize: '13px', fontWeight: 700, cursor: (waitlistSaving || !editWaitForm.name.trim()) ? 'not-allowed' : 'pointer', opacity: (waitlistSaving || !editWaitForm.name.trim()) ? 0.5 : 1 }}>Save</button>
                      </div>
                    </div>
                  ) : (
                    <div key={entry.id} style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 12px', marginBottom: '7px', borderRadius: '11px', border: seatable.length ? '1.5px solid #86efac' : '1px solid #e2e8f0', background: entry.status === 'notified' ? '#f0fdf4' : (seatable.length ? '#f7fee7' : 'white') }}>
                      <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: '#fff7ed', color: '#ea580c', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontWeight: 800 }}>
                        <span style={{ fontSize: '14px', lineHeight: 1 }}>{entry.partySize}</span>
                        <span style={{ fontSize: '7px', fontWeight: 700, textTransform: 'uppercase' }}>pax</span>
                      </div>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {entry.name}
                          {entry.status === 'notified' && <span style={{ fontSize: '9px', fontWeight: 700, color: '#16a34a', background: '#dcfce7', padding: '1px 6px', borderRadius: '5px' }}>NOTIFIED</span>}
                        </div>
                        <div style={{ fontSize: '11px', color: overdue ? '#dc2626' : '#94a3b8', fontWeight: overdue ? 700 : 400 }}>
                          waiting {mins}m{entry.quotedWait != null ? ` / quoted ${entry.quotedWait}m` : ''}{entry.phone ? ` · ${entry.phone}` : ''}
                        </div>
                        {seatable.length > 0 && (
                          <div style={{ fontSize: '11px', color: '#16a34a', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                            <FaChair size={9} /> Seat now → {seatable[0].name} ({seatable[0].cap} seats){seatable.length > 1 ? ` +${seatable.length - 1}` : ''}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '5px', flexShrink: 0 }}>
                        <button onClick={() => startEditWait(entry)} disabled={waitlistSaving} title="Edit" style={{ width: '34px', height: '34px', borderRadius: '9px', border: 'none', background: '#f1f5f9', color: '#64748b', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <FaEdit size={12} />
                        </button>
                        {entry.phone && (
                          <button onClick={() => notifyWaitlistEntry(entry)} disabled={waitlistSaving} title="Notify via WhatsApp" style={{ width: '34px', height: '34px', borderRadius: '9px', border: 'none', background: '#dcfce7', color: '#16a34a', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <FaConciergeBell size={13} />
                          </button>
                        )}
                        <button onClick={() => setWaitlistStatus(entry, 'seated')} disabled={waitlistSaving} title="Mark seated" style={{ width: '34px', height: '34px', borderRadius: '9px', border: 'none', background: '#dbeafe', color: '#2563eb', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <FaCheck size={13} />
                        </button>
                        <button onClick={() => setWaitlistStatus(entry, 'cancelled')} disabled={waitlistSaving} title="Remove" style={{ width: '34px', height: '34px', borderRadius: '9px', border: 'none', background: '#fee2e2', color: '#dc2626', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <FaTimes size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ), document.body);
      })()}

      {/* Shared Billing Modal — only mount when opened */}
      {billingModalOpen && (
        <TableBillingModal
          open={billingModalOpen}
          table={billingModalTable}
          onClose={() => { setBillingModalOpen(false); setBillingModalTable(null); }}
          selectedRestaurant={selectedRestaurant}
          restaurantName={selectedRestaurant?.name || ''}
          taxSettings={taxSettings}
          menuItems={menuItems}
          printSettings={printSettings}
          billingSettings={selectedRestaurant?.billingSettings || {}}
          countryCode={selectedRestaurant?.countryCode || 'IN'}
          businessType={selectedRestaurant?.businessType || 'restaurant'}
          onRefreshTables={() => loadFloorsAndTables(selectedRestaurant?.id, true)}
          onOptimisticTableUpdate={(tableId, newStatus) => {
            setFloors(prev => prev.map(floor => ({
              ...floor,
              tables: (floor.tables || []).map(t => {
                if (t.id === tableId) {
                  const updated = { ...t, status: newStatus, currentOrderId: null, currentOrderTotal: null };
                  if (newStatus === 'available') { updated.customerName = null; updated.startTime = null; }
                  return updated;
                }
                return t;
              })
            })));
            setTableStatusesForDate(prev => ({ ...prev, [tableId]: newStatus }));
          }}
        />
      )}

      {/* Move Order Modal */}
      {moveModalTable && (
        <MoveOrderModal
          isOpen={!!moveModalTable}
          onClose={() => setMoveModalTable(null)}
          sourceTable={moveModalTable}
          floors={floors}
          restaurantId={selectedRestaurant?.id}
          onMoveComplete={(oldTableId, newTableId) => {
            setFloors(prev => prev.map(floor => ({
              ...floor,
              tables: (floor.tables || []).map(t => {
                if (t.id === oldTableId) return { ...t, status: 'available', currentOrderId: null, currentOrderTotal: null, customerName: null, startTime: null };
                if (t.id === newTableId) return { ...t, status: 'occupied', currentOrderId: moveModalTable.currentOrderId };
                return t;
              })
            })));
            setTableStatusesForDate(prev => ({ ...prev, [oldTableId]: 'available', [newTableId]: 'occupied' }));
            setMoveModalTable(null);
          }}
        />
      )}

      {/* Quick View Order Modal */}
      {quickViewOrder && createPortal(
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', backdropFilter: 'blur(4px)', zIndex: 10002, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '20px' }} onClick={() => setQuickViewOrder(null)}>
          <div style={{ backgroundColor: 'white', borderRadius: '16px', boxShadow: '0 24px 48px rgba(0,0,0,0.15)', width: '100%', maxWidth: '400px', maxHeight: '80vh', overflow: 'auto' }} onClick={e => e.stopPropagation()}>
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '15px', fontWeight: '700', color: '#111827' }}>Table {quickViewOrder.tableName}</div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>Order #{quickViewOrder.orderNumber || quickViewOrder.id?.slice(-6)}</div>
              </div>
              <button onClick={() => setQuickViewOrder(null)} style={{ width: '28px', height: '28px', borderRadius: '8px', border: 'none', backgroundColor: '#f1f5f9', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <FaTimes size={12} color="#6b7280" />
              </button>
            </div>
            <div style={{ padding: '12px 20px' }}>
              {(quickViewOrder.items || []).map((item, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', padding: '6px 0', borderBottom: i < (quickViewOrder.items || []).length - 1 ? '1px solid #f8fafc' : 'none' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: '13px', fontWeight: '500', color: '#1f2937' }}>
                      <span style={{ color: '#6b7280', marginRight: '4px' }}>{item.quantity || 1}x</span>
                      {item.name}
                    </div>
                    {item.variant && <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '1px', paddingLeft: '20px' }}>{typeof item.variant === 'object' ? item.variant.name : item.variant}</div>}
                    {item.customizations?.length > 0 && <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '1px', paddingLeft: '20px' }}>{item.customizations.map(c => c.name || c).join(', ')}</div>}
                  </div>
                  <div style={{ fontSize: '13px', fontWeight: '600', color: '#374151', flexShrink: 0, marginLeft: '12px' }}>
                    {formatCurrency((item.price || 0) * (item.quantity || 1))}
                  </div>
                </div>
              ))}
              {(!quickViewOrder.items || quickViewOrder.items.length === 0) && (
                <div style={{ textAlign: 'center', padding: '20px', color: '#9ca3af', fontSize: '13px' }}>No items in this order</div>
              )}
            </div>
            <div style={{ padding: '12px 20px', borderTop: '1px dashed #e2e8f0', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {quickViewOrder.subtotal != null && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280' }}>
                  <span>Subtotal</span><span>{formatCurrency(quickViewOrder.subtotal)}</span>
                </div>
              )}
              {(quickViewOrder.taxes || quickViewOrder.taxBreakdown || []).map((tax, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#6b7280' }}>
                  <span>{tax.name || 'Tax'}</span><span>{formatCurrency(tax.amount || 0)}</span>
                </div>
              ))}
              {quickViewOrder.discount > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', color: '#059669' }}>
                  <span>Discount</span><span>-{formatCurrency(quickViewOrder.discount)}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '15px', fontWeight: '700', color: '#111827', marginTop: '4px', paddingTop: '6px', borderTop: '1px solid #e2e8f0' }}>
                <span>Total</span><span>{formatCurrency(quickViewOrder.finalAmount || quickViewOrder.total || 0)}</span>
              </div>
            </div>
            <div style={{ padding: '12px 20px 16px', display: 'flex', gap: '8px' }}>
              <button onClick={() => {
                setQuickViewOrder(null);
                const qp = `/dashboard?orderId=${quickViewOrder.id}&mode=edit&from=tables`;
                router.push(typeof window !== 'undefined' && window.__DINEOPEN_MOBILE_EMBED__ ? `/mobile${qp}` : qp);
              }} style={{
                flex: 1, padding: '10px', borderRadius: '10px', border: 'none', fontSize: '13px', fontWeight: '600',
                background: '#059669', color: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
              }}>
                <FaPlus size={10} /> Add Items
              </button>
              <button onClick={() => setQuickViewOrder(null)} style={{
                padding: '10px 20px', borderRadius: '10px', border: '1px solid #e2e8f0', fontSize: '13px', fontWeight: '600',
                background: 'white', color: '#6b7280', cursor: 'pointer',
              }}>
                Close
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      <NotificationContainer />
      {/* KRA "Send to KRA?" prompt (portaled) — shown by the shared bill-print hook when needed */}
      {KraPrompt}
    </div>
  );
};

export default TableManagement;
