'use client';

import { useState, useEffect, useCallback } from 'react';
import apiClient from '../../../../lib/api';
import { toJsDate } from '../../../../utils/dateParse';
import { FaPlus, FaEnvelope, FaMicrophone, FaStop, FaCheck, FaTimes, FaArrowRight, FaTruck, FaFileInvoice, FaExchangeAlt, FaUndoAlt, FaClipboardCheck, FaBoxes, FaWarehouse, FaIndustry, FaSpinner, FaEdit, FaBook, FaMoneyBillWave, FaPrint } from 'react-icons/fa';
import { fmtQty } from '../utils/formatQty';
import SupplierPayModal from '../../../../components/suppliers/SupplierPayModal';
import SupplierLedgerModal from '../../../../components/suppliers/SupplierLedgerModal';
import SupplierOpeningModal from '../../../../components/suppliers/SupplierOpeningModal';
import ReceiptVarianceModal, { poReceiptSummary } from './ReceiptVarianceModal';
import InvoiceDetailModal from './InvoiceDetailModal';

const BASE_SUB_TABS = [
  { key: 'suppliers', label: 'Suppliers' },
  { key: 'orders', label: 'Purchase Orders' },
  { key: 'requisitions', label: 'Requisitions' },
  { key: 'grn', label: 'Goods Receipt' },
  { key: 'invoices', label: 'Invoices' },
  { key: 'returns', label: 'Returns' },
  { key: 'transfers', label: 'Transfers' },
];

const pillStyle = (active) => ({
  padding: '6px 16px', borderRadius: 20, fontSize: 13, fontWeight: 600,
  border: 'none', cursor: 'pointer', whiteSpace: 'nowrap',
  background: active ? '#059669' : '#f3f4f6',
  color: active ? '#fff' : '#374151',
  transition: 'all 0.15s',
});

const btnPrimary = {
  display: 'inline-flex', alignItems: 'center', gap: 6,
  padding: '8px 16px', background: '#059669', color: '#fff',
  border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
};

const btnSmall = (bg = '#f3f4f6', color = '#374151') => ({
  padding: '4px 10px', background: bg, color, border: 'none',
  borderRadius: 6, fontSize: 12, fontWeight: 500, cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', gap: 4,
});

const th = { padding: '10px 12px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: '#6b7280', borderBottom: '2px solid #e5e7eb', whiteSpace: 'nowrap' };
const td = { padding: '10px 12px', fontSize: 13, color: '#111827', borderBottom: '1px solid #f3f4f6' };

const badge = (bg, color) => ({
  display: 'inline-block', padding: '2px 8px', borderRadius: 10,
  fontSize: 11, fontWeight: 600, background: bg, color,
});

const emptyState = (msg) => (
  <div style={{ textAlign: 'center', padding: '48px 16px', color: '#9ca3af' }}>
    <FaBoxes size={32} style={{ marginBottom: 12, opacity: 0.4 }} />
    <div style={{ fontSize: 14 }}>{msg}</div>
  </div>
);

const sectionHeader = (title, buttonLabel, onClick, extra, canAdd = true) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
    <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#111827' }}>{title}</h3>
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      {extra}
      {canAdd && <button style={btnPrimary} onClick={onClick}><FaPlus size={12} />{buttonLabel}</button>}
    </div>
  </div>
);

const priorityBadge = (priority) => {
  const map = { high: ['#fef2f2', '#dc2626'], medium: ['#fffbeb', '#d97706'], low: ['#f0fdf4', '#059669'] };
  const [bg, color] = map[priority] || map.low;
  return <span style={badge(bg, color)}>{priority}</span>;
};

const statusBadge = (status, colorFn, label) => {
  const c = colorFn ? colorFn(status) : '#6b7280';
  const color = typeof c === 'string' ? c : (c.text || '#374151');
  const bg = typeof c === 'string' ? `${c}18` : (c.bg || '#f3f4f6');
  return <span style={badge(bg, color)}>{label || status}</span>;
};

const invoiceStatusColor = (s) => {
  const map = { matched: { bg: '#dbeafe', text: '#1d4ed8' }, unmatched: { bg: '#fef3c7', text: '#92400e' }, paid: { bg: '#d1fae5', text: '#065f46' } };
  return map[s] || { bg: '#f3f4f6', text: '#374151' };
};

const returnTypeColor = (t) => {
  const map = { damaged: { bg: '#fef2f2', text: '#991b1b' }, expired: { bg: '#fef3c7', text: '#92400e' }, wrong: { bg: '#ede9fe', text: '#5b21b6' } };
  return map[t] || { bg: '#f3f4f6', text: '#374151' };
};

// Dates arrive as strings (Firestore backend) or {_seconds} objects (Postgres backend) —
// `new Date(obj)` renders "Invalid Date", so always go through toJsDate.
const fmtDate = (v) => { const d = toJsDate(v); return d ? d.toLocaleDateString() : '-'; };

// Paid / part paid / unpaid of a supplier bill (same rule as the server: "paid" with no amount = fully paid).
const invoicePayState = (inv) => {
  const total = Number(inv.totalAmount || inv.amount || inv.total || 0) || 0;
  const paidAmt = Number(inv.paidAmount) || 0;
  const paid = inv.paymentStatus === 'paid' ? Math.max(total, paidAmt) : paidAmt;
  const left = Math.max(0, Math.round((total - paid) * 100) / 100);
  if (total > 0 && left < 0.005) return { key: 'paid', label: 'Paid', bg: '#d1fae5', color: '#065f46', left: 0 };
  if (paid > 0) return { key: 'partial', label: 'Part paid', bg: '#fef3c7', color: '#92400e', left };
  return { key: 'unpaid', label: 'Unpaid', bg: '#fee2e2', color: '#991b1b', left };
};

export default function ProcurementTab({
  procurementSubTab, setProcurementSubTab,
  suppliers = [], purchaseOrders = [], grns = [], purchaseRequisitions = [],
  supplierInvoices = [], supplierReturns = [], stockTransfers = [],
  supplierPerformance = {},
  isMobile, formatCurrency,
  setShowAddSupplierModal, setShowAddPurchaseOrderModal, setShowAddGRNModal,
  setShowAddRequisitionModal, setShowAddInvoiceModal, setShowAddReturnModal, setShowAddTransferModal,
  handleUpdateReturnStatus, handleDeleteReturn, handleUpdateTransferStatus, handleDeleteTransfer, handleUpdateRequisitionStatus,
  handleDeleteSupplier, openEditSupplier, handleDeleteSupplierInvoice, handleUpdateOrderStatus, handleEditPurchaseOrder, handleEmailPurchaseOrder,
  getOrderStatusColor,
  startVoiceListeningPO, isListeningVoice, voiceTranscript, processingVoice, voiceError,
  smartSuggestions, loadingSuggestions,
  selectedPOForGRN, setSelectedPOForGRN,
  permissions = { read: true, add: true, update: true, delete: true },
  currentRestaurant = null,
  reloadProcurement = null, openLowStockPO = null, lowStockCount = 0,
  inventoryItems = [],
}) {
  // === Enterprise: Org detection + indent/delivery state ===
  const [orgSettings, setOrgSettings] = useState(null);
  const [orgId, setOrgId] = useState(null);
  const [indents, setIndents] = useState([]);
  const [indentsLoading, setIndentsLoading] = useState(false);
  const [deliveries, setDeliveries] = useState([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [warehouseStock, setWarehouseStock] = useState([]);
  const [warehouses, setWarehouses] = useState([]);
  const [showCreateIndent, setShowCreateIndent] = useState(false);
  const [indentForm, setIndentForm] = useState({ warehouseId: '', priority: 'medium', items: [{ name: '', quantity: '', unit: 'kg' }] });
  const [indentSubmitting, setIndentSubmitting] = useState(false);
  const [receiveLoading, setReceiveLoading] = useState({});
  const [toast, setToast] = useState(null);
  const [payFor, setPayFor] = useState(null);       // supplier being paid
  const [ledgerFor, setLedgerFor] = useState(null); // supplier statement open
  const [openingFor, setOpeningFor] = useState(null); // supplier whose opening balance is being set
  const [balances, setBalances] = useState({});        // supplierId → { balance, owed, advance, unpaidBills, paidBills, opening }
  const [invoicePayFilter, setInvoicePayFilter] = useState('all'); // Invoices: all | unpaid | paid
  const loadBalances = useCallback(async () => {
    if (!currentRestaurant?.id) return;
    try { const r = await apiClient.getSupplierBalances(currentRestaurant.id); setBalances(r?.balances || {}); }
    catch { setBalances({}); } // older server: no balance column values
  }, [currentRestaurant?.id]);
  useEffect(() => { loadBalances(); }, [loadBalances, suppliers.length, supplierInvoices]);
  const [receiptView, setReceiptView] = useState(null); // { po, grn } ordered-vs-received
  const [invoiceView, setInvoiceView] = useState(null); // supplier invoice open in the detail view
  const findPO = (id) => purchaseOrders.find(p => (p.id || p._id) === id) || null;
  const supplierNameOf = (id) => suppliers.find(s => (s.id || s._id) === id)?.name || '';

  // Printable purchase order → the browser's print dialog ("Save as PDF" / "Microsoft Print to PDF").
  // Same open-window-and-print approach as the supplier statement; works on web and desktop.
  const printPurchaseOrder = (po) => {
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) return;
    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const sup = suppliers.find(s => (s.id || s._id) === po.supplierId) || {};
    const supName = po.supplierName || sup.name || '';
    const r = currentRestaurant || {};
    const poNo = po.poNumber || po.id || po._id;
    const items = Array.isArray(po.items) ? po.items : [];
    const rows = items.map((it, i) => {
      const qty = Number(it.quantity) || 0;
      const price = Number(it.unitPrice) || 0;
      const line = it.totalPrice != null ? Number(it.totalPrice) || 0 : qty * price;
      const unit = it.purchaseUnit || it.unit || it.stockUnit || '';
      return `<tr><td>${i + 1}</td><td>${esc(it.inventoryItemName || it.itemName || it.name || '')}</td><td class="n">${esc(fmtQty(qty))} ${esc(unit)}</td><td class="n">${esc(formatCurrency(price))}</td><td class="n">${esc(formatCurrency(line))}</td></tr>`;
    }).join('');
    const total = Number(po.totalAmount || po.total) || items.reduce((s, it) => s + (Number(it.totalPrice) || (Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)), 0);
    const expected = po.expectedDeliveryDate ? fmtDate(po.expectedDeliveryDate) : '';
    const supLines = [sup.contactPerson, sup.phone, sup.email, sup.address].filter(Boolean).map(esc).join('<br>');
    const restLines = [r.address, r.phone, r.gstin ? `GSTIN: ${r.gstin}` : ''].filter(Boolean).map(esc).join('<br>');
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Purchase Order ${esc(poNo)}</title><style>
      body{font-family:system-ui,Arial,sans-serif;padding:28px;color:#111}h1{font-size:20px;margin:0 0 4px}
      .top{display:flex;justify-content:space-between;gap:24px;margin-bottom:20px}.muted{color:#555;font-size:12px;line-height:1.5}
      .box{display:flex;gap:24px;margin-bottom:18px}.box>div{flex:1;border:1px solid #e5e7eb;border-radius:8px;padding:10px 12px;font-size:13px}
      .lbl{font-size:11px;color:#6b7280;text-transform:uppercase;letter-spacing:.04em;margin-bottom:4px}
      table{width:100%;border-collapse:collapse;font-size:13px}th,td{border-bottom:1px solid #e5e7eb;padding:7px 8px;text-align:left}th{background:#f9fafb}
      .n{text-align:right;white-space:nowrap}.tot td{font-weight:700;border-bottom:none}.notes{margin-top:16px;font-size:13px}
      .sign{margin-top:48px;display:flex;justify-content:space-between;font-size:12px;color:#555}.sign div{border-top:1px solid #999;padding-top:4px;width:200px;text-align:center}
      @media print{body{padding:0}}</style></head><body>
      <div class="top"><div><h1>${esc(r.name || '')}</h1><div class="muted">${restLines}</div></div>
      <div style="text-align:right"><h1>PURCHASE ORDER</h1><div class="muted">PO #: <b>${esc(poNo)}</b><br>Date: ${esc(fmtDate(po.createdAt || po.date))}${expected ? `<br>Expected delivery: ${esc(expected)}` : ''}<br>Status: ${esc(String(po.status || '').replace(/_/g, ' '))}</div></div></div>
      <div class="box"><div><div class="lbl">Supplier</div><b>${esc(supName || '-')}</b>${supLines ? `<div class="muted">${supLines}</div>` : ''}</div>
      <div><div class="lbl">Deliver to</div><b>${esc(r.name || '')}</b>${r.address ? `<div class="muted">${esc(r.address)}</div>` : ''}</div></div>
      <table><thead><tr><th>#</th><th>Item</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>${rows}
      <tr class="tot"><td></td><td></td><td></td><td class="n">Total</td><td class="n">${esc(formatCurrency(total))}</td></tr></tbody></table>
      ${po.notes ? `<div class="notes"><b>Notes:</b> ${esc(po.notes)}</div>` : ''}
      <div class="sign"><div>Prepared by</div><div>Authorised signature</div></div>
      <script>window.onload=function(){window.print()}</script></body></html>`);
    w.document.close();
  };

  // Detect org membership from currentRestaurant
  useEffect(() => {
    if (!currentRestaurant?.organizationId) {
      setOrgSettings(null);
      setOrgId(null);
      return;
    }
    const loadOrg = async () => {
      try {
        const res = await apiClient.getOrganization(currentRestaurant.organizationId);
        if (res.success) {
          setOrgSettings(res.organization?.settings || {});
          setOrgId(res.organization?.id || currentRestaurant.organizationId);
          // Extract warehouses from outlets
          const wh = (res.outlets?.warehouses || []);
          setWarehouses(wh);
        }
      } catch (e) {
        console.error('Error loading org for procurement:', e);
      }
    };
    loadOrg();
  }, [currentRestaurant?.organizationId]);

  const hasWarehouse = orgSettings?.centralWarehouse && orgId;
  const hasKitchen = orgSettings?.centralKitchen && orgId;

  // Load indents for this outlet
  const loadIndents = useCallback(async () => {
    if (!orgId || !currentRestaurant?.id) return;
    try {
      setIndentsLoading(true);
      const res = await apiClient.getIndents(orgId, { requestingOutletId: currentRestaurant.id });
      if (res.success) setIndents(res.indents || []);
    } catch (e) {
      console.error('Error loading indents:', e);
    } finally {
      setIndentsLoading(false);
    }
  }, [orgId, currentRestaurant?.id]);

  // Load distribution plans with allocations for this outlet
  const loadDeliveries = useCallback(async () => {
    if (!orgId || !currentRestaurant?.id) return;
    try {
      setDeliveriesLoading(true);
      const res = await apiClient.getDistributionPlans(orgId, {});
      if (res.success) {
        // Filter plans that have allocations for this outlet
        const myDeliveries = (res.distributionPlans || []).filter(plan =>
          plan.allocations?.some(a => a.outletId === currentRestaurant.id)
        ).map(plan => ({
          ...plan,
          myAllocation: plan.allocations.find(a => a.outletId === currentRestaurant.id)
        }));
        setDeliveries(myDeliveries);
      }
    } catch (e) {
      console.error('Error loading deliveries:', e);
    } finally {
      setDeliveriesLoading(false);
    }
  }, [orgId, currentRestaurant?.id]);

  // Load data when sub-tab changes
  useEffect(() => {
    if (procurementSubTab === 'indents' && hasWarehouse) loadIndents();
    if (procurementSubTab === 'deliveries' && hasKitchen) loadDeliveries();
  }, [procurementSubTab, hasWarehouse, hasKitchen, loadIndents, loadDeliveries]);

  // Load warehouse stock when creating indent
  useEffect(() => {
    if (!showCreateIndent || !indentForm.warehouseId || !orgId) return;
    const load = async () => {
      try {
        const res = await apiClient.getWarehouseStock(orgId, indentForm.warehouseId);
        if (res.success) setWarehouseStock(res.inventory || []);
      } catch (e) {
        console.error('Error loading warehouse stock:', e);
      }
    };
    load();
  }, [showCreateIndent, indentForm.warehouseId, orgId]);

  const showToast = (msg, type = 'success') => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3500);
  };

  // Indent handlers
  const handleCreateIndent = async () => {
    if (!indentForm.warehouseId) return showToast('Select a warehouse', 'error');
    const validItems = indentForm.items.filter(i => i.name?.trim() && Number(i.quantity) > 0);
    if (!validItems.length) return showToast('Add at least one item with quantity', 'error');
    try {
      setIndentSubmitting(true);
      const res = await apiClient.createIndent(orgId, {
        requestingOutletId: currentRestaurant.id,
        warehouseId: indentForm.warehouseId,
        priority: indentForm.priority,
        items: validItems.map(i => ({
          inventoryItemName: i.name.trim(),
          inventoryItemId: i.inventoryItemId || null,
          requestedQty: Number(i.quantity),
          unit: i.unit || 'kg',
        })),
      });
      if (res.success) {
        showToast(`Indent ${res.indent?.indentNumber || ''} created`);
        setShowCreateIndent(false);
        setIndentForm({ warehouseId: '', priority: 'medium', items: [{ name: '', quantity: '', unit: 'kg' }] });
        loadIndents();
      }
    } catch (e) {
      showToast(e.message || 'Failed to create indent', 'error');
    } finally {
      setIndentSubmitting(false);
    }
  };

  const handleReceiveIndent = async (indent) => {
    try {
      setReceiveLoading(prev => ({ ...prev, [indent.id]: true }));
      const items = indent.items.map(i => ({
        inventoryItemId: i.inventoryItemId,
        inventoryItemName: i.inventoryItemName,
        receivedQty: i.pickedQty || i.approvedQty || i.requestedQty,
        unit: i.unit,
      }));
      const res = await apiClient.receiveIndent(orgId, indent.id, { items });
      if (res.success) {
        showToast(`Indent ${indent.indentNumber} received — stock updated`);
        loadIndents();
      }
    } catch (e) {
      showToast(e.message || 'Failed to receive indent', 'error');
    } finally {
      setReceiveLoading(prev => ({ ...prev, [indent.id]: false }));
    }
  };

  const handleCancelIndent = async (indent) => {
    if (!confirm(`Cancel indent ${indent.indentNumber}?`)) return;
    try {
      const res = await apiClient.cancelIndent(orgId, indent.id);
      if (res.success) {
        showToast(`Indent ${indent.indentNumber} cancelled`);
        loadIndents();
      }
    } catch (e) {
      showToast(e.message || 'Failed to cancel indent', 'error');
    }
  };

  const handleReceiveDelivery = async (plan) => {
    try {
      setReceiveLoading(prev => ({ ...prev, [`del_${plan.id}`]: true }));
      const alloc = plan.myAllocation;
      const res = await apiClient.receiveDistribution(orgId, plan.id, currentRestaurant.id, {
        actualReceivedQty: alloc.quantity,
      });
      if (res.success) {
        showToast(`${plan.itemName} received — stock updated`);
        loadDeliveries();
      }
    } catch (e) {
      showToast(e.message || 'Failed to receive delivery', 'error');
    } finally {
      setReceiveLoading(prev => ({ ...prev, [`del_${plan.id}`]: false }));
    }
  };

  const indentStatusColor = (s) => {
    const map = {
      requested: '#d97706', approved: '#2563eb', picking: '#7c3aed',
      dispatched: '#059669', in_transit: '#0891b2', received: '#16a34a',
      rejected: '#dc2626', cancelled: '#6b7280',
    };
    return map[s] || '#6b7280';
  };

  const tableWrap = { width: '100%', overflowX: 'auto' };
  const table = { width: '100%', borderCollapse: 'collapse', minWidth: isMobile ? 600 : 'auto' };

  const statusActions = (order) => {
    const s = order.status;
    const btns = [];
    if (s === 'pending') btns.push({ label: 'Approve', next: 'approved', icon: <FaCheck size={10} />, bg: '#d1fae5', color: '#065f46' });
    if (s === 'approved') btns.push({ label: 'Send', next: 'sent', icon: <FaArrowRight size={10} />, bg: '#dbeafe', color: '#1d4ed8' });
    if (s === 'sent') btns.push({ label: 'Receive', next: 'received', icon: <FaTruck size={10} />, bg: '#d1fae5', color: '#065f46' });
    if (s !== 'received' && s !== 'cancelled') btns.push({ label: 'Cancel', next: 'cancelled', icon: <FaTimes size={10} />, bg: '#fef2f2', color: '#991b1b' });
    return btns;
  };

  const renderSuppliers = () => (
    <div>
      {sectionHeader('Suppliers', 'Add Supplier', () => setShowAddSupplierModal(true), null, permissions.add)}
      {suppliers.length === 0 ? emptyState('No suppliers added yet') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Name</th><th style={th}>Contact</th><th style={th}>Balance</th><th style={th}>Phone</th>
              <th style={th}>Email</th><th style={th}>Rating</th><th style={th}>Actions</th>
            </tr></thead>
            <tbody>
              {suppliers.map(s => {
                const perf = supplierPerformance[s.id] || supplierPerformance[s._id];
                return (
                  <tr key={s.id || s._id}>
                    <td style={{ ...td, fontWeight: 600 }}>{s.name}</td>
                    <td style={td}>{s.contactPerson || s.contact || '-'}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }} data-testid="supplier-balance">
                      {(() => {
                        const b = balances[s.id || s._id];
                        if (!b || (Math.abs(b.balance) < 0.005 && !b.unpaidBills)) return <span style={{ color: '#9ca3af', fontSize: 12 }}>{b && b.paidBills ? 'All paid' : '-'}</span>;
                        if (b.balance < 0) return <span style={{ color: '#1d4ed8', fontWeight: 600 }}>{formatCurrency(-b.balance)} <span style={{ fontSize: 11, fontWeight: 500 }}>advance</span></span>;
                        return (
                          <span style={{ color: '#b91c1c', fontWeight: 700 }}>{formatCurrency(b.balance)}
                            <span style={{ display: 'block', fontSize: 11, fontWeight: 500, color: '#6b7280' }}>{b.unpaidBills} unpaid{b.paidBills ? ` · ${b.paidBills} paid` : ''}</span>
                          </span>
                        );
                      })()}
                    </td>
                    <td style={td}>{s.phone || '-'}</td>
                    <td style={td}>{s.email || '-'}</td>
                    <td style={td}>
                      {perf ? (
                        <span style={badge(perf.rating >= 4 ? '#d1fae5' : perf.rating >= 3 ? '#fef3c7' : '#fef2f2', perf.rating >= 4 ? '#065f46' : perf.rating >= 3 ? '#92400e' : '#991b1b')}>
                          {perf.rating?.toFixed(1) || '-'}/5
                        </span>
                      ) : <span style={{ color: '#9ca3af', fontSize: 12 }}>N/A</span>}
                    </td>
                    <td style={td}>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                        {permissions.update && (
                          <button data-testid="supplier-pay" style={btnSmall('#d1fae5', '#065f46')} onClick={() => setPayFor({ id: s.id || s._id, name: s.name })}>
                            <FaMoneyBillWave size={10} /> Pay
                          </button>
                        )}
                        <button data-testid="supplier-statement" style={btnSmall('#dbeafe', '#1e40af')} onClick={() => setLedgerFor({ id: s.id || s._id, name: s.name })}>
                          <FaBook size={10} /> Statement
                        </button>
                        {permissions.update && (
                          <button data-testid="supplier-opening" style={btnSmall('#f3f4f6', '#374151')} title="Opening balance from your old book"
                            onClick={() => setOpeningFor({ id: s.id || s._id, name: s.name })}>
                            {balances[s.id || s._id]?.opening ? 'Opening ✓' : '+ Opening'}
                          </button>
                        )}
                        {permissions.update && openEditSupplier && (
                          <button data-testid="supplier-edit" style={btnSmall('#f3f4f6', '#374151')} title="Edit name, phone, address… (delete is inside)"
                            onClick={() => openEditSupplier(s)}>
                            <FaEdit size={10} /> Edit
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderPurchaseOrders = () => (
    <div>
      {sectionHeader('Purchase Orders', 'Create PO', () => setShowAddPurchaseOrderModal(true),
        permissions.add ? (<>
          {openLowStockPO && lowStockCount > 0 && (
            <button data-testid="po-reorder-low-stock" style={{ ...btnSmall('#fef2f2', '#991b1b'), padding: '8px 14px', fontSize: 13, fontWeight: 600 }} onClick={openLowStockPO}>
              <FaBoxes size={12} /> Reorder low stock ({lowStockCount})
            </button>
          )}
          <button
            style={{ ...btnSmall(isListeningVoice ? '#fef2f2' : '#f0fdf4', isListeningVoice ? '#991b1b' : '#059669'), padding: '8px 14px', fontSize: 13, fontWeight: 600 }}
            onClick={startVoiceListeningPO}
            disabled={processingVoice}
          >
            {isListeningVoice ? <><FaStop size={12} /> Stop</> : <><FaMicrophone size={12} /> Voice PO</>}
          </button>
        </>) : null,
        permissions.add
      )}

      {isListeningVoice && voiceTranscript && (
        <div style={{ padding: '8px 12px', background: '#f0fdf4', borderRadius: 8, marginBottom: 12, fontSize: 13, color: '#065f46' }}>
          Listening: &ldquo;{voiceTranscript}&rdquo;
        </div>
      )}
      {voiceError && (
        <div style={{ padding: '8px 12px', background: '#fef2f2', borderRadius: 8, marginBottom: 12, fontSize: 13, color: '#991b1b' }}>
          {voiceError}
        </div>
      )}

      {smartSuggestions?.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, marginBottom: 16, fontSize: 13, color: '#065f46' }}>
          <FaClipboardCheck size={14} />
          <span><strong>AI suggests</strong> reordering {smartSuggestions.length} item{smartSuggestions.length > 1 ? 's' : ''} based on usage patterns</span>
        </div>
      )}

      {purchaseOrders.length === 0 ? emptyState('No purchase orders yet') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>PO #</th><th style={th}>Supplier</th><th style={th}>Items</th>
              <th style={th}>Total</th><th style={th}>Status</th><th style={th}>Date</th><th style={th}>Actions</th>
            </tr></thead>
            <tbody>
              {purchaseOrders.map(po => (
                <tr key={po.id || po._id}>
                  <td style={{ ...td, fontWeight: 600 }}>{po.poNumber || po.id || po._id}</td>
                  <td style={td}>{po.supplierName || supplierNameOf(po.supplierId) || '-'}</td>
                  <td style={td}>{po.items?.length || 0}</td>
                  <td style={td}>{formatCurrency(po.totalAmount || po.total || 0)}</td>
                  <td style={td}>{statusBadge(po.status, getOrderStatusColor)}</td>
                  <td style={td}>{fmtDate(po.createdAt || po.date)}</td>
                  <td style={td}>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {statusActions(po).map((a, i) => (
                        <button key={i} style={btnSmall(a.bg, a.color)} onClick={() => handleUpdateOrderStatus(po.id || po._id, a.next)}>
                          {a.icon} {a.label}
                        </button>
                      ))}
                      {handleEditPurchaseOrder && !['received', 'delivered', 'cancelled'].includes(po.status) && (
                        <button style={btnSmall('#dbeafe', '#1e40af')} onClick={() => handleEditPurchaseOrder(po)} title="Edit order">
                          <FaEdit size={10} /> Edit
                        </button>
                      )}
                      {grns.some(g => g.purchaseOrderId === (po.id || po._id)) && (
                        <button data-testid="po-received" style={btnSmall('#f0fdf4', '#065f46')} onClick={() => setReceiptView({ po })} title="Ordered vs received">
                          <FaClipboardCheck size={10} /> Received
                        </button>
                      )}
                      <button data-testid="po-print" style={btnSmall('#f3f4f6', '#374151')} onClick={() => printPurchaseOrder(po)} title="Print or save as PDF">
                        <FaPrint size={10} /> PDF
                      </button>
                      <button style={btnSmall('#ede9fe', '#5b21b6')} onClick={() => handleEmailPurchaseOrder(po)} title="Email to supplier">
                        <FaEnvelope size={10} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderRequisitions = () => (
    <div>
      {sectionHeader('Purchase Requisitions', 'New Requisition', () => setShowAddRequisitionModal(true), null, permissions.add)}
      {purchaseRequisitions.length === 0 ? emptyState('No requisitions yet') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Date</th><th style={th}>Requested By</th><th style={th}>Items</th>
              <th style={th}>Priority</th><th style={th}>Status</th><th style={th}></th>
            </tr></thead>
            <tbody>
              {purchaseRequisitions.map(r => (
                <tr key={r.id || r._id}>
                  <td style={td}>{fmtDate(r.createdAt || r.date)}</td>
                  <td style={{ ...td, fontWeight: 600 }}>{r.requestedByName || r.requestedByRole || '-'}</td>
                  <td style={td}>
                    {(r.items || []).map((it, k) => <div key={k}>{it.inventoryItemName || 'Item'} — {it.quantity} {it.unit || ''}</div>)}
                    {r.reason ? <div style={{ fontSize: 12, color: '#6b7280' }}>{r.reason}</div> : null}
                  </td>
                  <td style={td}>{priorityBadge(r.priority || 'low')}</td>
                  <td style={td}>{statusBadge(r.status, getOrderStatusColor)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    {permissions.update && handleUpdateRequisitionStatus && r.status === 'pending' && (
                      <span style={{ display: 'inline-flex', gap: 6 }}>
                        <button style={btnSmall('#ecfdf5', '#047857')} onClick={() => handleUpdateRequisitionStatus(r, 'approved')}><FaCheck size={10} /> Approve</button>
                        <button style={btnSmall('#fef2f2', '#991b1b')} onClick={() => handleUpdateRequisitionStatus(r, 'rejected')}><FaTimes size={10} /> Reject</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderGRN = () => (
    <div>
      {sectionHeader('Goods Receipt Notes', 'Record Receipt', () => setShowAddGRNModal(true), null, permissions.add)}
      {grns.length === 0 ? emptyState('No goods receipts recorded') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>GRN #</th><th style={th}>PO Ref</th><th style={th}>Received Date</th>
              <th style={th}>Items</th><th style={th}>Status</th><th style={th}>Difference (whole PO)</th>
            </tr></thead>
            <tbody>
              {grns.map(g => {
                const po = findPO(g.purchaseOrderId);
                const v = po ? poReceiptSummary(po, grns) : null;
                return (
                  <tr key={g.id || g._id} data-testid="grn-row" onClick={() => setReceiptView({ po, grn: g })} style={{ cursor: 'pointer' }} title="See ordered vs received">
                    <td style={{ ...td, fontWeight: 600, color: '#1d4ed8' }}>{g.grnNumber || g.id || g._id}</td>
                    <td style={td}>{po?.orderNumber || po?.poNumber || g.poReference || g.purchaseOrderId || '-'}</td>
                    <td style={td}>{fmtDate(g.receivedAt || g.receivedDate || g.createdAt)}</td>
                    <td style={td}>{g.items?.length || 0}</td>
                    <td style={td}>{statusBadge(g.status || 'received', getOrderStatusColor)}</td>
                    <td style={td}>
                      {!v ? <span style={{ color: '#9ca3af', fontSize: 12 }}>View</span>
                        : v.short === 0 && v.extra === 0 && v.rejected === 0 ? <span style={badge('#d1fae5', '#065f46')}>All received</span>
                        : <span style={{ display: 'inline-flex', gap: 4, flexWrap: 'wrap' }}>
                          {v.short > 0 && <span style={badge('#fef2f2', '#991b1b')}>{v.short} short</span>}
                          {v.extra > 0 && <span style={badge('#dbeafe', '#1d4ed8')}>{v.extra} extra</span>}
                          {v.rejected > 0 && <span style={badge('#fef3c7', '#92400e')}>{v.rejected} rejected</span>}
                        </span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderInvoices = () => (
    <div>
      {sectionHeader('Supplier Invoices', 'Add Invoice', () => setShowAddInvoiceModal(true), null, permissions.add)}
      {supplierInvoices.length > 0 && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {[['all', 'All', supplierInvoices.length], ['unpaid', 'Unpaid', supplierInvoices.filter(i => invoicePayState(i).key !== 'paid').length], ['paid', 'Paid', supplierInvoices.filter(i => invoicePayState(i).key === 'paid').length]].map(([k, label, n]) => (
            <button key={k} type="button" data-testid={`inv-filter-${k}`} onClick={() => setInvoicePayFilter(k)}
              style={{ padding: '6px 12px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer', border: `1px solid ${invoicePayFilter === k ? '#059669' : '#e5e7eb'}`, background: invoicePayFilter === k ? '#ecfdf5' : '#fff', color: invoicePayFilter === k ? '#065f46' : '#374151' }}>
              {label} ({n})
            </button>
          ))}
        </div>
      )}
      {supplierInvoices.length === 0 ? emptyState('No invoices recorded') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Invoice #</th><th style={th}>Supplier</th><th style={th}>Date</th>
              <th style={th}>Amount</th><th style={th}>Payment</th><th style={th}>Status</th>
              {permissions.delete && handleDeleteSupplierInvoice && <th style={th}></th>}
            </tr></thead>
            <tbody>
              {supplierInvoices.filter(inv => invoicePayFilter === 'all' || (invoicePayFilter === 'paid') === (invoicePayState(inv).key === 'paid')).map(inv => (
                <tr key={inv.id || inv._id} data-testid="invoice-row">
                  <td style={{ ...td, fontWeight: 600 }}>
                    {inv.invoiceNumber || inv.id || inv._id}
                    {inv.isOpeningBalance && <div style={{ fontSize: '11px', fontWeight: 600, color: '#6b7280' }}>from old book</div>}
                    {inv.kraInvoiceNumber && <div style={{ fontSize: '11.5px', fontWeight: 500, color: '#64748b', wordBreak: 'break-all' }}>KRA: {inv.kraInvoiceNumber}</div>}
                    {inv.stockAdded && <div style={{ fontSize: '11px', fontWeight: 600, color: '#15803d' }}>Stock added</div>}
                    <button type="button" data-testid="invoice-view" style={{ ...btnSmall('#eff6ff', '#1d4ed8'), marginTop: 4 }} onClick={() => setInvoiceView(inv)}>
                      <FaFileInvoice size={10} /> View
                    </button>
                  </td>
                  <td style={td}>{inv.supplierName || inv.supplier || (suppliers.find(s => (s.id || s._id) === (inv.supplierId || inv.supplier_id))?.name) || '-'}</td>
                  <td style={td}>{fmtDate(inv.invoiceDate || inv.date || inv.invoice_date || inv.receivedDate || inv.createdAt)}</td>
                  <td style={td}>{formatCurrency(inv.totalAmount || inv.amount || inv.total || inv.subtotal || 0)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    {(() => { const ps = invoicePayState(inv); return (
                      <>
                        <span data-testid="invoice-pay-state" style={badge(ps.bg, ps.color)}>{ps.label}</span>
                        {ps.key === 'partial' && <div style={{ fontSize: 11, color: '#92400e', marginTop: 2 }}>{formatCurrency(ps.left)} left</div>}
                      </>
                    ); })()}
                  </td>
                  <td style={td}>
                    <span style={badge(...Object.values(invoiceStatusColor(inv.status)))}>
                      {inv.status || 'unmatched'}
                    </span>
                  </td>
                  {permissions.delete && handleDeleteSupplierInvoice && (
                    <td style={td}>
                      {/* Only unpaid invoices can be deleted (server enforces the same rule). */}
                      {!((Number(inv.paidAmount) || 0) > 0 || ['paid', 'partial'].includes(inv.paymentStatus) || inv.status === 'paid') && (
                        <button style={btnSmall('#fef2f2', '#991b1b')} onClick={() => handleDeleteSupplierInvoice(inv)}>
                          <FaTimes size={10} /> Delete
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const itemsSummary = (items = []) => items.map(i => `${i.inventoryItemName || 'Item'} ${fmtQty(i.quantity)}${i.unit ? ' ' + i.unit : ''}`).join(', ') || '-';
  const RETURN_LABEL = { pending: 'Pending', approved: 'Approved', returned: 'Sent', credited: 'Credited', rejected: 'Rejected' };
  const TRANSFER_LABEL = { pending: 'Pending', approved: 'Approved', in_transit: 'In transit', completed: 'Moved', cancelled: 'Cancelled' };

  const renderReturns = () => (
    <div>
      {sectionHeader('Supplier Returns', 'New Return', () => setShowAddReturnModal(true), null, permissions.add)}
      <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 12 }}>
        Send damaged, expired or wrong goods back. Stock is taken out only when you mark a return <b>Sent</b>; mark it <b>Credited</b> once the supplier gives the credit.
      </div>
      {supplierReturns.length === 0 ? emptyState('No returns recorded') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Date</th><th style={th}>Supplier</th><th style={th}>Type</th>
              <th style={th}>Items</th><th style={th}>Value</th><th style={th}>Status</th><th style={th}></th>
            </tr></thead>
            <tbody>
              {supplierReturns.map(r => {
                const st = r.status || 'pending';
                const open = st === 'pending' || st === 'approved';
                const supplierName = r.supplierName || suppliers.find(x => (x.id || x._id) === r.supplierId)?.name || '-';
                return (
                  <tr key={r.id || r._id}>
                    <td style={td}>{fmtDate(r.createdAt)}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{supplierName}</td>
                    <td style={td}>
                      <span style={badge(...Object.values(returnTypeColor(r.returnType || r.type)))}>
                        {String(r.returnType || r.type || '-').replace('_', ' ')}
                      </span>
                    </td>
                    <td style={{ ...td, maxWidth: 260 }}>{itemsSummary(r.items)}{r.reason ? <div style={{ fontSize: 11, color: '#6b7280' }}>{r.reason}</div> : null}</td>
                    <td style={td}>{r.totalAmount > 0 ? formatCurrency(r.totalAmount) : '-'}</td>
                    <td style={td}>{statusBadge(st, getOrderStatusColor, RETURN_LABEL[st])}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {permissions.update && handleUpdateReturnStatus && open && (
                          <>
                            <button style={btnSmall('#ecfdf5', '#047857')} onClick={() => handleUpdateReturnStatus(r, 'returned')}><FaTruck size={10} /> Mark sent</button>
                            <button style={btnSmall('#fef2f2', '#991b1b')} onClick={() => handleUpdateReturnStatus(r, 'rejected')}><FaTimes size={10} /> Reject</button>
                          </>
                        )}
                        {permissions.update && handleUpdateReturnStatus && st === 'returned' && (
                          <button style={btnSmall('#eff6ff', '#1d4ed8')} onClick={() => handleUpdateReturnStatus(r, 'credited')}><FaCheck size={10} /> Credited</button>
                        )}
                        {permissions.delete && handleDeleteReturn && (open || st === 'rejected') && !r.stockDeducted && (
                          <button style={btnSmall()} onClick={() => handleDeleteReturn(r)}>Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const renderTransfers = () => (
    <div>
      {sectionHeader('Stock Transfers', 'New Transfer', () => setShowAddTransferModal(true), null, permissions.add)}
      <div style={{ fontSize: 12.5, color: '#64748b', marginBottom: 12 }}>
        Move stock between storage areas of this outlet (e.g. Store → Bar). Total stock does not change — the move is logged in each item&apos;s history.
      </div>
      {stockTransfers.length === 0 ? emptyState('No transfers recorded') : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Date</th><th style={th}>From</th><th style={th}>To</th>
              <th style={th}>Items</th><th style={th}>Status</th><th style={th}></th>
            </tr></thead>
            <tbody>
              {stockTransfers.map(t => {
                const st = t.status || 'pending';
                const open = st === 'pending' || st === 'approved' || st === 'in_transit';
                return (
                  <tr key={t.id || t._id}>
                    <td style={td}>{fmtDate(t.createdAt)}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{t.fromLocation || t.from || '-'}</td>
                    <td style={{ ...td, fontWeight: 600 }}>{t.toLocation || t.to || '-'}</td>
                    <td style={{ ...td, maxWidth: 260 }}>{itemsSummary(t.items)}</td>
                    <td style={td}>{statusBadge(st, getOrderStatusColor, TRANSFER_LABEL[st])}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {permissions.update && handleUpdateTransferStatus && open && (
                          <>
                            <button style={btnSmall('#ecfdf5', '#047857')} onClick={() => handleUpdateTransferStatus(t, 'completed')}><FaCheck size={10} /> Mark moved</button>
                            <button style={btnSmall('#fef2f2', '#991b1b')} onClick={() => handleUpdateTransferStatus(t, 'cancelled')}><FaTimes size={10} /> Cancel</button>
                          </>
                        )}
                        {permissions.delete && handleDeleteTransfer && (st === 'pending' || st === 'cancelled') && (
                          <button style={btnSmall()} onClick={() => handleDeleteTransfer(t)}>Delete</button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  // === Warehouse Indents (outlet side) ===
  const renderIndents = () => (
    <div>
      {toast && (
        <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 500,
          background: toast.type === 'error' ? '#fef2f2' : '#f0fdf4',
          color: toast.type === 'error' ? '#dc2626' : '#059669',
          border: `1px solid ${toast.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
        }}>
          {toast.msg}
        </div>
      )}

      {!showCreateIndent ? (
        <>
          {sectionHeader('Warehouse Indents', 'Request Stock', () => setShowCreateIndent(true), null, permissions.add)}

          {indentsLoading ? (
            <div style={{ textAlign: 'center', padding: 40, color: '#9ca3af' }}>
              <FaSpinner size={20} style={{ animation: 'spin 1s linear infinite' }} />
              <div style={{ marginTop: 8, fontSize: 13 }}>Loading indents...</div>
              <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
            </div>
          ) : indents.length === 0 ? (
            emptyState('No indent requests yet. Request stock from your warehouse.')
          ) : (
            <div style={tableWrap}>
              <table style={table}>
                <thead><tr>
                  <th style={th}>Indent #</th><th style={th}>Warehouse</th><th style={th}>Items</th>
                  <th style={th}>Priority</th><th style={th}>Status</th><th style={th}>Date</th><th style={th}>Actions</th>
                </tr></thead>
                <tbody>
                  {indents.map(ind => {
                    const color = indentStatusColor(ind.status);
                    return (
                      <tr key={ind.id}>
                        <td style={{ ...td, fontWeight: 600 }}>{ind.indentNumber || ind.id}</td>
                        <td style={td}>{ind.warehouseName || warehouses.find(w => w.id === ind.warehouseId)?.name || ind.warehouseId || '-'}</td>
                        <td style={td}>{ind.items?.length || 0}</td>
                        <td style={td}>{priorityBadge(ind.priority || 'medium')}</td>
                        <td style={td}>
                          <span style={badge(`${color}18`, color)}>{ind.status}</span>
                        </td>
                        <td style={td}>{ind.createdAt ? new Date(ind.createdAt._seconds ? ind.createdAt._seconds * 1000 : ind.createdAt).toLocaleDateString() : '-'}</td>
                        <td style={td}>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {(ind.status === 'dispatched' || ind.status === 'in_transit') && (
                              <button
                                style={btnSmall('#d1fae5', '#065f46')}
                                onClick={() => handleReceiveIndent(ind)}
                                disabled={receiveLoading[ind.id]}
                              >
                                {receiveLoading[ind.id] ? <FaSpinner size={10} style={{ animation: 'spin 1s linear infinite' }} /> : <FaCheck size={10} />}
                                {' '}Receive
                              </button>
                            )}
                            {ind.status === 'requested' && (
                              <button style={btnSmall('#fef2f2', '#991b1b')} onClick={() => handleCancelIndent(ind)}>
                                <FaTimes size={10} /> Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        /* Create Indent Form */
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: '#111827' }}>Request Stock from Warehouse</h3>
            <button style={btnSmall()} onClick={() => setShowCreateIndent(false)}>
              <FaTimes size={10} /> Cancel
            </button>
          </div>

          <div style={{ display: 'flex', gap: 12, marginBottom: 16, flexWrap: 'wrap' }}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Warehouse</label>
              <select
                value={indentForm.warehouseId}
                onChange={e => setIndentForm(f => ({ ...f, warehouseId: e.target.value }))}
                style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 13 }}
              >
                <option value="">Select warehouse...</option>
                {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </select>
            </div>
            <div style={{ minWidth: 140 }}>
              <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 4 }}>Priority</label>
              <select
                value={indentForm.priority}
                onChange={e => setIndentForm(f => ({ ...f, priority: e.target.value }))}
                style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #d1d5db', fontSize: 13 }}
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>
          </div>

          {/* Warehouse stock hint */}
          {indentForm.warehouseId && warehouseStock.length > 0 && (
            <div style={{ padding: '8px 12px', background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: 8, marginBottom: 12, fontSize: 12, color: '#065f46' }}>
              <strong>{warehouseStock.length}</strong> items available in this warehouse. Pick items below or type freely.
            </div>
          )}

          {/* Items */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 8 }}>Items</label>
            {indentForm.items.map((item, idx) => (
              <div key={idx} style={{ display: 'flex', gap: 8, marginBottom: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 2, minWidth: 160 }}>
                  <input
                    type="text"
                    placeholder="Item name"
                    list={`wh-stock-${idx}`}
                    value={item.name}
                    onChange={e => {
                      const items = [...indentForm.items];
                      items[idx].name = e.target.value;
                      // Auto-fill inventoryItemId if matching warehouse stock
                      const match = warehouseStock.find(s => s.name === e.target.value);
                      if (match) {
                        items[idx].inventoryItemId = match.id;
                        items[idx].unit = match.unit || items[idx].unit;
                      }
                      setIndentForm(f => ({ ...f, items }));
                    }}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db', fontSize: 13 }}
                  />
                  <datalist id={`wh-stock-${idx}`}>
                    {warehouseStock.map(s => <option key={s.id} value={s.name}>{s.name} ({fmtQty(s.currentStock)} {s.unit})</option>)}
                  </datalist>
                </div>
                <input
                  type="number" placeholder="Qty" min="0" step="0.01"
                  value={item.quantity}
                  onChange={e => { const items = [...indentForm.items]; items[idx].quantity = e.target.value; setIndentForm(f => ({ ...f, items })); }}
                  style={{ width: 80, padding: '8px 10px', borderRadius: 6, border: '1px solid #d1d5db', fontSize: 13 }}
                />
                <select
                  value={item.unit}
                  onChange={e => { const items = [...indentForm.items]; items[idx].unit = e.target.value; setIndentForm(f => ({ ...f, items })); }}
                  style={{ width: 70, padding: '8px 6px', borderRadius: 6, border: '1px solid #d1d5db', fontSize: 13 }}
                >
                  {['kg', 'g', 'l', 'ml', 'pcs', 'box', 'pack', 'dozen'].map(u => <option key={u} value={u}>{u}</option>)}
                </select>
                {indentForm.items.length > 1 && (
                  <button
                    onClick={() => { const items = indentForm.items.filter((_, i) => i !== idx); setIndentForm(f => ({ ...f, items })); }}
                    style={{ ...btnSmall('#fef2f2', '#991b1b'), padding: '6px 8px' }}
                  >
                    <FaTimes size={10} />
                  </button>
                )}
              </div>
            ))}
            <button
              onClick={() => setIndentForm(f => ({ ...f, items: [...f.items, { name: '', quantity: '', unit: 'kg' }] }))}
              style={{ ...btnSmall('#f0fdf4', '#059669'), marginTop: 4 }}
            >
              <FaPlus size={10} /> Add Item
            </button>
          </div>

          <button
            onClick={handleCreateIndent}
            disabled={indentSubmitting}
            style={{ ...btnPrimary, opacity: indentSubmitting ? 0.6 : 1 }}
          >
            {indentSubmitting ? <FaSpinner size={12} style={{ animation: 'spin 1s linear infinite' }} /> : <FaWarehouse size={12} />}
            {' '}Submit Indent Request
          </button>
        </div>
      )}
    </div>
  );

  // === Central Kitchen Deliveries (outlet side) ===
  const renderDeliveries = () => (
    <div>
      {toast && (
        <div style={{ padding: '10px 14px', borderRadius: 8, marginBottom: 14, fontSize: 13, fontWeight: 500,
          background: toast.type === 'error' ? '#fef2f2' : '#f0fdf4',
          color: toast.type === 'error' ? '#dc2626' : '#059669',
          border: `1px solid ${toast.type === 'error' ? '#fecaca' : '#bbf7d0'}`,
        }}>
          {toast.msg}
        </div>
      )}

      {sectionHeader('Kitchen Deliveries', '', null, null, false)}

      {deliveriesLoading ? (
        <div style={{ textAlign: 'center', padding: 40, color: '#9ca3af' }}>
          <FaSpinner size={20} style={{ animation: 'spin 1s linear infinite' }} />
          <div style={{ marginTop: 8, fontSize: 13 }}>Loading deliveries...</div>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
        </div>
      ) : deliveries.length === 0 ? (
        emptyState('No deliveries from central kitchen yet.')
      ) : (
        <div style={tableWrap}>
          <table style={table}>
            <thead><tr>
              <th style={th}>Item</th><th style={th}>From Kitchen</th><th style={th}>Quantity</th>
              <th style={th}>Status</th><th style={th}>Dispatched</th><th style={th}>Actions</th>
            </tr></thead>
            <tbody>
              {deliveries.map(plan => {
                const alloc = plan.myAllocation;
                const color = indentStatusColor(alloc.status);
                return (
                  <tr key={plan.id}>
                    <td style={{ ...td, fontWeight: 600 }}>{plan.itemName || '-'}</td>
                    <td style={td}>{plan.centralKitchenName || plan.centralKitchenId || '-'}</td>
                    <td style={td}>{fmtQty(alloc.quantity)} {plan.unit || ''}</td>
                    <td style={td}>
                      <span style={badge(`${color}18`, color)}>{alloc.status}</span>
                    </td>
                    <td style={td}>
                      {alloc.dispatchedAt
                        ? new Date(alloc.dispatchedAt._seconds ? alloc.dispatchedAt._seconds * 1000 : alloc.dispatchedAt).toLocaleDateString()
                        : '-'}
                    </td>
                    <td style={td}>
                      {(alloc.status === 'dispatched' || alloc.status === 'in_transit') ? (
                        <button
                          style={btnSmall('#d1fae5', '#065f46')}
                          onClick={() => handleReceiveDelivery(plan)}
                          disabled={receiveLoading[`del_${plan.id}`]}
                        >
                          {receiveLoading[`del_${plan.id}`] ? <FaSpinner size={10} style={{ animation: 'spin 1s linear infinite' }} /> : <FaCheck size={10} />}
                          {' '}Receive
                        </button>
                      ) : alloc.status === 'received' ? (
                        <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 500 }}>Received{alloc.actualReceivedQty ? ` (${alloc.actualReceivedQty})` : ''}</span>
                      ) : (
                        <span style={{ fontSize: 12, color: '#9ca3af' }}>Pending dispatch</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  const subTabContent = {
    suppliers: renderSuppliers,
    orders: renderPurchaseOrders,
    requisitions: renderRequisitions,
    grn: renderGRN,
    invoices: renderInvoices,
    returns: renderReturns,
    transfers: renderTransfers,
    indents: renderIndents,
    deliveries: renderDeliveries,
  };

  // Build dynamic sub-tabs list based on org features and outlet type
  const outletType = currentRestaurant?.outletType || 'outlet';
  const isWarehouseOrKitchen = outletType === 'warehouse' || outletType === 'central_kitchen';
  const allowOutletProcurement = orgSettings?.allowOutletProcurement !== false; // default true if not set

  // Determine which base tabs to show:
  // - Standalone restaurants or warehouse/kitchen: always show all base tabs
  // - Outlets in org with centralWarehouse ON and allowOutletProcurement OFF: hide external procurement tabs
  const showExternalProcurement = !orgId || isWarehouseOrKitchen || allowOutletProcurement || !orgSettings?.centralWarehouse;

  const baseTabs = showExternalProcurement
    ? BASE_SUB_TABS
    : [{ key: 'transfers', label: 'Transfers' }]; // only transfers when external procurement disabled

  const subTabs = [
    ...baseTabs,
    ...(hasWarehouse && !isWarehouseOrKitchen ? [{ key: 'indents', label: 'Indents', icon: FaWarehouse }] : []),
    ...(hasKitchen && outletType === 'outlet' ? [{ key: 'deliveries', label: 'Deliveries', icon: FaIndustry }] : []),
  ];

  // Auto-switch to first valid tab if current tab is no longer visible
  useEffect(() => {
    if (subTabs.length > 0 && !subTabs.find(t => t.key === procurementSubTab)) {
      setProcurementSubTab(subTabs[0].key);
    }
  }, [subTabs.length, showExternalProcurement]);

  return (
    <div>
      {/* Sub-tab pills */}
      <div style={{
        display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4, marginBottom: 20,
        WebkitOverflowScrolling: 'touch', scrollbarWidth: 'none',
      }}>
        {subTabs.map(t => (
          <button
            key={t.key}
            style={pillStyle(procurementSubTab === t.key)}
            onClick={() => setProcurementSubTab(t.key)}
          >
            {t.icon && <t.icon size={11} style={{ marginRight: 4, verticalAlign: 'middle' }} />}
            {t.label}
          </button>
        ))}
      </div>

      {/* Active sub-tab content */}
      <div style={{ background: '#fff', borderRadius: 12, padding: isMobile ? 12 : 20, border: '1px solid #e5e7eb' }}>
        {(subTabContent[procurementSubTab] || renderSuppliers)()}
      </div>

      {payFor && (
        <SupplierPayModal restaurantId={currentRestaurant?.id} supplier={payFor} formatCurrency={formatCurrency}
          onClose={() => setPayFor(null)} onDone={() => { showToast(`Payment to ${payFor.name} saved`); loadBalances(); reloadProcurement && reloadProcurement(); }} />
      )}
      {ledgerFor && (
        <SupplierLedgerModal restaurantId={currentRestaurant?.id} supplier={ledgerFor} formatCurrency={formatCurrency} restaurantName={currentRestaurant?.name || ''}
          canEdit={!!permissions.update}
          onClose={() => setLedgerFor(null)} onChanged={() => { loadBalances(); reloadProcurement && reloadProcurement(); }} />
      )}
      {openingFor && (
        <SupplierOpeningModal restaurantId={currentRestaurant?.id} supplier={openingFor}
          onClose={() => setOpeningFor(null)}
          onSaved={() => { showToast(`Opening balance for ${openingFor.name} saved`); loadBalances(); reloadProcurement && reloadProcurement(); }} />
      )}
      {invoiceView && (
        <InvoiceDetailModal invoice={invoiceView} payState={invoicePayState(invoiceView)} formatCurrency={formatCurrency}
          stockUnitOf={(id) => (inventoryItems.find(x => x.id === id) || {}).unit || ''}
          supplierName={invoiceView.supplierName || invoiceView.supplier || supplierNameOf(invoiceView.supplierId || invoiceView.supplier_id)}
          onClose={() => setInvoiceView(null)} />
      )}
      {receiptView && (
        <ReceiptVarianceModal po={receiptView.po} grn={receiptView.grn} grns={grns} formatCurrency={formatCurrency}
          supplierName={supplierNameOf(receiptView.po?.supplierId || receiptView.grn?.supplierId)} onClose={() => setReceiptView(null)} />
      )}
    </div>
  );
}
