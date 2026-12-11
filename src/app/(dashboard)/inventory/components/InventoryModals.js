'use client';

import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FaTimes, FaPlus, FaTrash, FaSave, FaCamera, FaMinus, FaClipboardList, FaImage, FaCheckCircle, FaExclamationTriangle, FaSearch, FaMagic, FaEye, FaBoxes, FaArrowDown, FaKeyboard, FaPaste, FaReceipt, FaHistory, FaChevronDown, FaCheck, FaFileImage, FaCloudUploadAlt, FaLink } from 'react-icons/fa';
import SmartImportModalInline from './SmartImportModal';
import apiClient from '@/lib/api';
import { convertUnits, UNIT_CONVERSIONS, billLineUnit, convertForItem, isPackUnit, isPackLine, packBaseUnit, billLineStockQty, itemPackSizeOf, fixedBillUnit } from '../utils/unitConversion';

// Supplier bills are in kg / litres even when the stock item is kept in g / ml. The invoice line offers
// the bigger unit and converts on save (12 kg cumin → 12000 g), so stock never shows "12 g".
export function invoiceBuyUnits(itemUnit) {
  const u = String(itemUnit || '').toLowerCase().trim();
  const dim = UNIT_CONVERSIONS[u]?.dimension;
  // + bag / box: bought in packs ("7 bag, 1 bag = 26 kg") — not for items already kept in bags / boxes
  const packs = isPackUnit(u) ? [] : ['bag', 'box'];
  if (dim === 'mass') return ['kg', 'g', ...packs];
  if (dim === 'volume') return ['l', 'ml', ...packs];
  return itemUnit ? [itemUnit, ...packs] : [];
}
// Pack size the item already has (Edit item → purchase unit bag, 1 bag = 26 kg), in kg / L / stock unit.
export const itemPackSize = (inv, packUnit) => itemPackSizeOf(inv, packUnit);
export const defaultInvoiceBuyUnit = (itemUnit) => invoiceBuyUnits(itemUnit)[0] || itemUnit || '';
// Line amount: what the user typed in Amount, else qty × rate.
export const invoiceLineAmount = (it) => {
  if (it.amount !== undefined && it.amount !== '' && it.amount !== null) return parseFloat(it.amount) || 0;
  return (parseFloat(it.quantity) || 0) * (parseFloat(it.unitPrice) || 0);
};
import { fmtQty } from '../utils/formatQty';
import { OpeningFields, emptyOpening } from '../../../../components/suppliers/SupplierOpeningModal';

// AI-made recipes are off: the owner writes every recipe (flip to bring the generator back).
const SHOW_AI_RECIPE = false;
const units = ['kg', 'g', 'mg', 'L', 'ml', 'cl', 'fl oz', 'oz', 'lb', 'pcs', 'dozen', 'bunch', 'bottle', 'can', 'bag', 'box', 'pack', 'case', 'keg', 'scoop', 'tub', 'peg', 'shot'];

const inputStyle = {
  width: '100%', padding: '11px 14px', borderRadius: '10px', border: '1.5px solid #e8ecf1',
  fontSize: '14px', outline: 'none', transition: 'all 0.2s', boxSizing: 'border-box',
  backgroundColor: '#fff', color: '#1f2937'
};

const labelStyle = { display: 'block', marginBottom: '6px', fontWeight: 600, fontSize: '12px', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em' };

const fieldWrap = { marginBottom: '14px' };

const primaryBtn = {
  padding: '11px 24px', background: 'linear-gradient(135deg, #059669, #10b981)', color: 'white', border: 'none',
  borderRadius: '10px', fontSize: '13px', fontWeight: 700, cursor: 'pointer', display: 'inline-flex',
  alignItems: 'center', gap: '6px', transition: 'all 0.2s', boxShadow: '0 2px 8px rgba(5,150,105,0.3)'
};

const secondaryBtn = {
  padding: '11px 20px', backgroundColor: '#f1f5f9', color: '#374151', border: '1px solid #e2e8f0',
  borderRadius: '10px', fontSize: '13px', fontWeight: 600, cursor: 'pointer', display: 'inline-flex',
  alignItems: 'center', gap: '6px', transition: 'all 0.2s'
};

const dangerBtn = {
  padding: '6px 10px', backgroundColor: '#fef2f2', color: '#ef4444', border: 'none',
  borderRadius: '6px', fontSize: '12px', cursor: 'pointer', display: 'inline-flex',
  alignItems: 'center', gap: '4px'
};

const footerStyle = {
  display: 'flex', justifyContent: 'flex-end', gap: '10px',
  marginTop: '16px', paddingTop: '14px', borderTop: '1px solid #f3f4f6'
};

const rowStyle = {
  display: 'flex', gap: '10px', alignItems: 'center', marginBottom: '8px',
  padding: '10px', backgroundColor: '#f9fafb', borderRadius: '10px'
};

// ─── Custom Dropdown Select ─────────────────────────────────────────────────
function CustomSelect({ value, onChange, options, placeholder = 'Select...', creatable = false }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const ref = useRef(null);
  const searchRef = useRef(null);

  useEffect(() => {
    const handleClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  useEffect(() => {
    if (open && searchRef.current) searchRef.current.focus();
  }, [open]);

  const filtered = options.filter(o => {
    const label = typeof o === 'string' ? o : o.label;
    return label.toLowerCase().includes(search.toLowerCase());
  });

  // Check if search text exactly matches an existing option
  const exactMatch = search.trim() && filtered.some(o => {
    const label = typeof o === 'string' ? o : o.label;
    return label.toLowerCase() === search.trim().toLowerCase();
  });

  const showCreateOption = creatable && search.trim() && !exactMatch;

  const selectedLabel = (() => {
    if (!value) return null;
    const found = options.find(o => (typeof o === 'string' ? o : o.value) === value);
    return found ? (typeof found === 'string' ? found : found.label) : value;
  })();

  const showSearch = options.length > 5 || creatable;

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => { setOpen(!open); setSearch(''); }}
        style={{
          ...inputStyle, display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          cursor: 'pointer', textAlign: 'left', padding: '11px 14px',
          borderColor: open ? '#059669' : '#e8ecf1',
          boxShadow: open ? '0 0 0 3px rgba(5,150,105,0.08)' : 'none',
        }}
      >
        <span style={{ color: selectedLabel ? '#1f2937' : '#94a3b8', fontWeight: selectedLabel ? 500 : 400 }}>
          {selectedLabel || placeholder}
        </span>
        <FaChevronDown size={10} style={{ color: '#94a3b8', transition: 'transform 0.2s', transform: open ? 'rotate(180deg)' : 'none' }} />
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0,
          backgroundColor: 'white', borderRadius: '12px', border: '1.5px solid #e8ecf1',
          boxShadow: '0 8px 24px rgba(0,0,0,0.12)', zIndex: 50, overflow: 'hidden',
          maxHeight: '260px', display: 'flex', flexDirection: 'column',
        }}>
          {showSearch && (
            <div style={{ padding: '8px 10px', borderBottom: '1px solid #f1f5f9' }}>
              <input
                ref={searchRef}
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={creatable ? 'Search or type new...' : 'Search...'}
                style={{
                  width: '100%', padding: '7px 10px', border: '1.5px solid #e8ecf1', borderRadius: '8px',
                  fontSize: '13px', outline: 'none', boxSizing: 'border-box', backgroundColor: '#f8fafc',
                }}
                onFocus={e => { e.target.style.borderColor = '#059669'; }}
                onBlur={e => { e.target.style.borderColor = '#e8ecf1'; }}
              />
            </div>
          )}
          <div style={{ overflowY: 'auto', maxHeight: '200px' }}>
            {filtered.length === 0 && !showCreateOption && (
              <div style={{ padding: '12px 14px', color: '#94a3b8', fontSize: '13px', textAlign: 'center' }}>No options</div>
            )}
            {filtered.map((o, i) => {
              const val = typeof o === 'string' ? o : o.value;
              const label = typeof o === 'string' ? o : o.label;
              const isSelected = val === value;
              return (
                <button
                  key={val + i}
                  type="button"
                  onClick={() => { onChange(val); setOpen(false); }}
                  style={{
                    width: '100%', padding: '10px 14px', border: 'none', textAlign: 'left',
                    backgroundColor: isSelected ? '#ecfdf5' : 'transparent', cursor: 'pointer',
                    fontSize: '13px', fontWeight: isSelected ? 600 : 400,
                    color: isSelected ? '#059669' : '#374151',
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    transition: 'background-color 0.1s',
                  }}
                  onMouseEnter={e => { if (!isSelected) e.target.style.backgroundColor = '#f8fafc'; }}
                  onMouseLeave={e => { if (!isSelected) e.target.style.backgroundColor = 'transparent'; }}
                >
                  {label}
                  {isSelected && <FaCheck size={11} style={{ color: '#059669' }} />}
                </button>
              );
            })}
            {showCreateOption && (
              <button
                type="button"
                onClick={() => { onChange(search.trim()); setOpen(false); setSearch(''); }}
                style={{
                  width: '100%', padding: '10px 14px', border: 'none', textAlign: 'left',
                  backgroundColor: '#f0fdf4', cursor: 'pointer',
                  fontSize: '13px', fontWeight: 600, color: '#059669',
                  display: 'flex', alignItems: 'center', gap: '6px',
                  borderTop: filtered.length > 0 ? '1px solid #e8ecf1' : 'none',
                  transition: 'background-color 0.1s',
                }}
                onMouseEnter={e => { e.target.style.backgroundColor = '#dcfce7'; }}
                onMouseLeave={e => { e.target.style.backgroundColor = '#f0fdf4'; }}
              >
                <FaPlus size={10} /> Create &quot;{search.trim()}&quot;
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FocusInput({ style, type, onChange, value, ...props }) {
  const isNumeric = type === 'number';
  // For numeric inputs, keep the raw text while typing so decimals aren't stripped.
  // E.g. typing "1." would parseFloat to 1, losing the decimal point.
  const [rawText, setRawText] = useState('');
  const [isFocused, setIsFocused] = useState(false);

  const displayValue = isNumeric && isFocused ? rawText : (value ?? '');

  const handleChange = (e) => {
    if (isNumeric) {
      const text = e.target.value;
      if (text === '' || text === '-' || text === '.' || text === '-.' || /^-?\d*\.?\d*$/.test(text)) {
        setRawText(text);
        const num = parseFloat(text);
        if (!isNaN(num)) {
          onChange && onChange({ ...e, target: { ...e.target, value: num } });
        } else if (text === '' || text === '0') {
          onChange && onChange({ ...e, target: { ...e.target, value: 0 } });
        }
      }
    } else {
      onChange && onChange(e);
    }
  };

  return (
    <input
      style={style || inputStyle}
      type={isNumeric ? 'text' : (type || 'text')}
      inputMode={isNumeric ? 'decimal' : undefined}
      value={displayValue}
      onChange={handleChange}
      onFocus={e => {
        e.target.style.borderColor = '#059669';
        e.target.style.boxShadow = '0 0 0 3px rgba(5,150,105,0.08)';
        if (isNumeric) {
          setIsFocused(true);
          setRawText(value !== undefined && value !== null && value !== 0 ? String(value) : '');
        }
      }}
      onBlur={e => {
        e.target.style.borderColor = '#e8ecf1';
        e.target.style.boxShadow = 'none';
        if (isNumeric) {
          setIsFocused(false);
          const num = parseFloat(rawText);
          if (!isNaN(num)) {
            onChange && onChange({ ...e, target: { ...e.target, value: num } });
          }
        }
      }}
      {...props}
    />
  );
}

function FocusTextarea({ style, ...props }) {
  return (
    <textarea
      style={{ ...(style || inputStyle), minHeight: '60px', resize: 'vertical' }}
      onFocus={e => { e.target.style.borderColor = '#059669'; e.target.style.boxShadow = '0 0 0 3px rgba(5,150,105,0.08)'; }}
      onBlur={e => { e.target.style.borderColor = '#e8ecf1'; e.target.style.boxShadow = 'none'; }}
      {...props}
    />
  );
}

function FocusSelect({ style, children, ...props }) {
  return (
    <select
      style={{ ...(style || inputStyle), cursor: 'pointer', appearance: 'auto' }}
      onFocus={e => { e.target.style.borderColor = '#059669'; e.target.style.boxShadow = '0 0 0 3px rgba(5,150,105,0.08)'; }}
      onBlur={e => { e.target.style.borderColor = '#e8ecf1'; e.target.style.boxShadow = 'none'; }}
      {...props}
    >
      {children}
    </select>
  );
}

function ModalShell({ show, onClose, title, children, footer, getModalStyles, getModalContentStyles }) {
  if (!show || typeof document === 'undefined') return null;
  return createPortal(
    <div style={{ ...getModalStyles(), zIndex: 10002, backdropFilter: 'blur(4px)' }} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ ...getModalContentStyles(), padding: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column', maxHeight: '90vh', borderRadius: '16px', boxShadow: '0 20px 60px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05)' }}>
        <div style={{
          background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
          padding: '18px 22px',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexShrink: 0,
        }}>
          <h2 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: 'white', letterSpacing: '-0.01em' }}>{title}</h2>
          <button
            onClick={onClose}
            style={{
              background: 'rgba(255,255,255,0.15)', border: 'none', color: 'white',
              cursor: 'pointer', padding: '7px', borderRadius: '8px', display: 'flex',
              alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s',
            }}
            onMouseEnter={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.25)'; }}
            onMouseLeave={e => { e.currentTarget.style.background = 'rgba(255,255,255,0.15)'; }}
          >
            <FaTimes size={13} />
          </button>
        </div>
        <div style={{ padding: '22px', overflowY: 'auto', flex: 1, backgroundColor: '#fafcfe' }}>
          {children}
        </div>
        {footer && (
          <div style={{ padding: '16px 22px', borderTop: '1px solid #e8ecf1', backgroundColor: 'white', flexShrink: 0 }}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// ─── Section Header ─────────────────────────────────────────────────────────
function SectionHeader({ icon, title }) {
  return (
    <div style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: '8px', margin: '4px 0 2px', paddingBottom: '6px', borderBottom: '1px solid #f1f5f9' }}>
      <div style={{ width: '22px', height: '22px', borderRadius: '6px', background: 'linear-gradient(135deg, #059669, #10b981)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {icon}
      </div>
      <span style={{ fontSize: '12px', fontWeight: 700, color: '#334155', textTransform: 'uppercase', letterSpacing: '0.06em' }}>{title}</span>
    </div>
  );
}

// ─── Manual Item Form (shared between Add & Edit) ───────────────────────────
// Same normalisation the server uses to re-use a stock item: case, spaces, punctuation ignored.
const normItemName = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\u0080-\uffff]+/g, ' ').trim();

// While typing a new item's name, show stock items that already exist so the user adds stock to
// them (or edits them) instead of creating a second "Tomato". Nothing found → carry on adding new.
function ExistingItemSuggestions({ name, inventoryItems, onAddStock, onEdit }) {
  const q = normItemName(name);
  if (q.length < 2 || !inventoryItems?.length) return null;
  const words = q.split(' ');
  const scored = [];
  for (const it of inventoryItems) {
    const n = normItemName(it.name);
    if (!n) continue;
    const score = n === q ? 0 : n.startsWith(q) ? 1 : n.split(' ').some(w => w.startsWith(q)) ? 2 : words.every(w => n.includes(w)) ? 3 : -1;
    if (score >= 0) scored.push({ it, score });
  }
  if (!scored.length) {
    return <span style={{ fontSize: 11.5, color: '#6b7280' }}>Not in your stock yet — this will be added as a new item.</span>;
  }
  scored.sort((a, b) => a.score - b.score || String(a.it.name).localeCompare(String(b.it.name)));
  const exact = scored[0].score === 0;
  return (
    <div style={{ marginTop: 6, border: `1px solid ${exact ? '#fcd34d' : '#e5e7eb'}`, borderRadius: 10, background: exact ? '#fffbeb' : '#f9fafb', overflow: 'hidden' }}>
      <div style={{ padding: '7px 10px', fontSize: 12, fontWeight: 600, color: exact ? '#92400e' : '#374151' }}>
        {exact ? 'This item is already in your stock — add to it instead of making a second one:' : 'Already in your stock:'}
      </div>
      {scored.slice(0, 5).map(({ it }) => (
        <div key={it.id || it._id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderTop: '1px solid #eef0f2', background: '#fff' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 600, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.name}</div>
            <div style={{ fontSize: 11.5, color: '#6b7280' }}>{fmtQty(it.currentStock)} {it.unit || ''} in stock{it.category ? ` · ${it.category}` : ''}</div>
          </div>
          {onAddStock && <button type="button" onClick={() => onAddStock(it)} style={{ padding: '6px 10px', borderRadius: 8, border: 'none', background: '#059669', color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap' }}>+ Add stock</button>}
          {onEdit && <button type="button" onClick={() => onEdit(it)} style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid #d1d5db', background: '#fff', color: '#374151', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>Edit</button>}
        </div>
      ))}
      <div style={{ padding: '6px 10px', fontSize: 11.5, color: '#6b7280', borderTop: '1px solid #eef0f2' }}>
        {exact ? 'Still a different item? Change the name a little (e.g. “Tomato puree”) and add it.' : 'None of these? Carry on below to add it as a new item.'}
      </div>
    </div>
  );
}

function ManualItemForm({ formData, setFormData, categories, suppliers, simple = false, inventoryItems, onAddStock, onEditExisting, invSettings = null, isEdit = false, originalUnit = '', originalStock = null }) {
  // Fixed units (Inventory → Categories & units): on an existing item only the owner / admin change the unit.
  const lockUnits = isEdit && invSettings?.fixedUnits === true && invSettings?.canEdit !== true;
  const catDefault = (name) => ((invSettings?.categories || []).find(c => String(c.name).toLowerCase() === String(name || '').toLowerCase())?.defaultUnit || '');
  // Add form shows only what is needed to start; the rest sits under "More options".
  const [more, setMore] = useState(!simple);
  const update = (field, value) => setFormData(prev => ({ ...prev, [field]: value }));

  // Picking a purchase + stock unit that are a known same-dimension pair (kg↔g, L↔ml,
  // dozen↔pcs…) auto-fills the conversion factor so operators never hand-type "1000".
  // Custom packs (bottle→ml, case→pcs) can't be derived → the field stays manual.
  const updateUnitField = (field, value) => setFormData(prev => {
    const next = { ...prev, [field]: value };
    const pu = field === 'purchaseUnit' ? value : prev.purchaseUnit;
    const su = field === 'unit' ? value : prev.unit;
    if (pu && su && pu !== su) {
      const derived = convertUnits(1, pu, su);
      if (derived && derived !== 1) next.conversionFactor = derived;
    }
    return next;
  });
  const updateMulti = (fields) => setFormData(prev => ({ ...prev, ...fields }));

  const categoryOptions = categories.map(c => ({ value: c.name || c, label: c.name || c }));
  const unitOptions = units.map(u => ({ value: u, label: u }));
  const supplierOptions = suppliers.map(s => ({ value: s.name || s.id, label: s.name }));

  const u = formData.unit || 'unit';
  // "1 <unit> = N ___": suggest a unit of the other kind (pcs item → g; kg / L item → pcs).
  const stockKind = UNIT_CONVERSIONS[String(formData.unit || '').toLowerCase().trim()]?.dimension;
  const otherKindUnit = stockKind === 'mass' || stockKind === 'volume' ? 'pcs' : 'g';
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '14px 16px' }}>
      {simple && (
        <div style={{ gridColumn: '1 / -1', padding: '10px 12px', borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: 12.5, color: '#065f46', lineHeight: 1.5 }}>
          Add an <b>ingredient</b> you buy — e.g. Chicken, Rice, Milk — then link it to dishes in <b>Link dishes</b> so it reduces when they are sold.
          Selling something as it is (Coke, water, chips)? Use the <b>Sold as is</b> tab instead — tick Track on the menu item; it re-uses a stock item with the same name.
        </div>
      )}
      <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
        <label style={labelStyle}>Item name *</label>
        <FocusInput value={formData.name} onChange={e => update('name', e.target.value)} placeholder="e.g. Chicken, Basmati Rice, Milk" />
        {simple && <ExistingItemSuggestions name={formData.name} inventoryItems={inventoryItems} onAddStock={onAddStock} onEdit={onEditExisting} />}
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Counted in (unit) *</label>
        {lockUnits ? (
          <div data-testid="item-unit-locked" style={{ padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: 10, background: '#f9fafb', fontWeight: 600 }}>{formData.unit || '—'}</div>
        ) : (
          <CustomSelect value={formData.unit} onChange={v => updateUnitField('unit', v)} options={unitOptions} placeholder="kg, L, pcs…" />
        )}
        <span style={{ fontSize: 11, color: '#6b7280' }}>{lockUnits ? 'Units are fixed — only the owner or admin can change them.' : 'How you measure it: kg, L, pcs, bottle…'}</span>
        {(() => {
          // Editing an item's unit: say what happens to the stock before saving (the server converts it).
          const from = String(originalUnit || '').trim(), to = String(formData.unit || '').trim();
          if (!isEdit || !from || !to || from.toLowerCase() === to.toLowerCase()) return null;
          const a = UNIT_CONVERSIONS[from.toLowerCase()], b = UNIT_CONVERSIONS[to.toLowerCase()];
          const st = Number(originalStock) || 0;
          const f = (n) => Math.round(n * 10000) / 10000;
          return a && b && a.dimension === b.dimension ? (
            <span data-testid="unit-change-note" style={{ fontSize: 11.5, color: '#047857', fontWeight: 600 }}>
              Stock will be converted: {f(st)} {from} = {f(convertUnits(st, from, to))} {to}. Cost and low-stock level follow.
            </span>
          ) : (
            <span data-testid="unit-change-note" style={{ fontSize: 11.5, color: '#b45309', fontWeight: 600 }}>
              {from} and {to} are different kinds of unit — the stock number stays {f(st)}. Correct it after saving if needed.
            </span>
          );
        })()}
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>How much you have now</label>
        <FocusInput type="number" value={formData.currentStock} onChange={e => update('currentStock', parseFloat(e.target.value) || 0)} />
        <span style={{ fontSize: 11, color: '#6b7280' }}>In {u}. Leave 0 if you will add it later.</span>
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Low-stock alert at</label>
        <FocusInput type="number" value={formData.minStock} onChange={e => update('minStock', parseFloat(e.target.value) || 0)} placeholder="e.g. 5" />
        <span style={{ fontSize: 11, color: '#6b7280' }}>We warn you when it falls below this ({u}).</span>
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Cost per {u}</label>
        <FocusInput type="number" step="0.01" value={formData.costPerUnit} onChange={e => update('costPerUnit', parseFloat(e.target.value) || 0)} />
        <span style={{ fontSize: 11, color: '#6b7280' }}>Optional — used for food-cost reports.</span>
      </div>
      <button type="button" onClick={() => setMore(m => !m)}
        style={{ gridColumn: '1 / -1', justifySelf: 'start', background: 'none', border: 'none', color: '#059669', fontSize: 13, fontWeight: 700, cursor: 'pointer', padding: 0 }}>
        {more ? '▾ Hide more options' : '▸ More options (category, purchase unit, supplier, expiry…)'}
      </button>
      {more && (<>
      <div style={fieldWrap}>
        <label style={labelStyle}>Category</label>
        <CustomSelect value={formData.category} options={categoryOptions} placeholder="Select category" creatable
          onChange={v => {
            // A new item starts in its category's unit (Inventory → Categories & units), unless a unit was already picked.
            const d = !isEdit ? catDefault(v) : '';
            if (d && (!formData.unit || formData.unit === catDefault(formData.category))) updateMulti({ category: v, unit: d });
            else update('category', v);
          }} />
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Max Stock</label>
        <FocusInput type="number" value={formData.maxStock} onChange={e => update('maxStock', parseFloat(e.target.value) || 0)} placeholder="Maximum capacity" />
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Purchase Unit (optional)</label>
        {lockUnits ? (
          <div style={{ padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: 10, background: '#f9fafb', fontWeight: 600 }}>{formData.purchaseUnit || 'Same as stock unit'}</div>
        ) : (
          <CustomSelect value={formData.purchaseUnit || ''} onChange={v => updateUnitField('purchaseUnit', v)} options={unitOptions} placeholder="Same as stock unit" />
        )}
        <span style={{ fontSize: 11, color: '#6b7280' }}>Buy in this unit (e.g. bottle, case), track/deduct in the stock unit.</span>
      </div>
      {formData.purchaseUnit && formData.purchaseUnit !== formData.unit && (
        <div style={fieldWrap}>
          <label style={labelStyle}>1 {formData.purchaseUnit} = ? {formData.unit || 'stock units'}</label>
          {lockUnits ? (
            <div style={{ padding: '10px 12px', border: '1px solid #e5e7eb', borderRadius: 10, background: '#f9fafb', fontWeight: 600 }}>{formData.conversionFactor || 1}</div>
          ) : (
            <FocusInput type="number" step="any" value={formData.conversionFactor || ''} onChange={e => update('conversionFactor', parseFloat(e.target.value) || 1)} placeholder="e.g. 750" />
          )}
          <span style={{ fontSize: 11, color: '#6b7280' }}>
            {convertUnits(1, formData.purchaseUnit, formData.unit) !== 1
              ? 'Auto-filled for standard units — edit only if needed.'
              : 'Enter how many stock units are in 1 purchase unit (custom pack).'}
          </span>
        </div>
      )}
      <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
        <label style={labelStyle}>Recipe uses a different kind of unit? (optional)</label>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 13, color: '#374151', whiteSpace: 'nowrap' }}>1 {u} =</span>
          <FocusInput type="text" inputMode="decimal" data-testid="unit-equivalent-qty" style={{ maxWidth: 110 }}
            value={formData.unitEquivalent?.quantity ?? ''}
            onChange={e => update('unitEquivalent', { unit: formData.unitEquivalent?.unit || otherKindUnit, quantity: e.target.value })}
            placeholder="e.g. 180" />
          <select value={formData.unitEquivalent?.unit || otherKindUnit} data-testid="unit-equivalent-unit"
            onChange={e => update('unitEquivalent', { unit: e.target.value, quantity: formData.unitEquivalent?.quantity ?? '' })}
            style={{ padding: '8px 10px', borderRadius: 8, border: '1px solid #e5e7eb', fontSize: 13 }}>
            {['g', 'kg', 'ml', 'L', 'pcs'].map(x => <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <span style={{ fontSize: 11, color: '#6b7280' }}>
          Only when a recipe uses a different kind of unit — e.g. Apple counted in pcs, recipe in g: 1 pcs = 180 g. Without it those recipe lines don&apos;t reduce stock.
        </span>
      </div>
      <SectionHeader icon={<FaReceipt size={10} color="white" />} title="Tracking" />
      <div style={fieldWrap}>
        <label style={labelStyle}>Supplier</label>
        <CustomSelect value={formData.supplier} onChange={v => update('supplier', v)} options={supplierOptions} placeholder="Select supplier" />
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Barcode</label>
        <FocusInput value={formData.barcode} onChange={e => update('barcode', e.target.value)} placeholder="Scan or enter barcode" />
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>MFG Date</label>
        <FocusInput type="date" value={formData.mfgDate} onChange={e => {
          const mfg = e.target.value;
          const updates = { mfgDate: mfg };
          if (mfg && formData.expiryDays && formData.expiryMethod === 'days') {
            const d = new Date(mfg);
            d.setDate(d.getDate() + parseInt(formData.expiryDays));
            updates.expiryDate = d.toISOString().split('T')[0];
          }
          updateMulti(updates);
        }} />
      </div>
      <div style={fieldWrap}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
          <span style={labelStyle}>{formData.expiryMethod === 'days' ? 'Expiry Days' : 'Expiry Date'}</span>
          <button type="button" onClick={() => {
            if (formData.expiryMethod === 'days') {
              updateMulti({ expiryMethod: 'date', expiryDays: '', expiryDate: '' });
            } else {
              updateMulti({ expiryMethod: 'days', expiryDays: '', expiryDate: '' });
            }
          }} style={{
            background: 'none', border: 'none', color: '#059669', fontSize: '11px', fontWeight: 600,
            cursor: 'pointer', padding: 0
          }}>
            Use {formData.expiryMethod === 'days' ? 'date' : 'days'} instead
          </button>
        </div>
        {formData.expiryMethod === 'days' ? (
          <FocusInput type="number" min="1" value={formData.expiryDays} onChange={e => {
            const days = e.target.value;
            const updates = { expiryDays: days };
            if (formData.mfgDate && days) {
              const d = new Date(formData.mfgDate);
              d.setDate(d.getDate() + parseInt(days));
              updates.expiryDate = d.toISOString().split('T')[0];
            } else {
              updates.expiryDate = '';
            }
            updateMulti(updates);
          }} placeholder="e.g. 3" />
        ) : (
          <FocusInput type="date" value={formData.expiryDate} onChange={e => update('expiryDate', e.target.value)} />
        )}
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Location</label>
        <FocusInput value={formData.location} onChange={e => update('location', e.target.value)} placeholder="e.g. Walk-in cooler, Shelf A" />
      </div>
      <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
        <label style={labelStyle}>Description</label>
        <FocusTextarea value={formData.description} onChange={e => update('description', e.target.value)} placeholder="Optional notes about this item" />
      </div>
      </>)}
    </div>
  );
}

// ─── Add / Edit Item Modal ───────────────────────────────────────────────────
function AddEditItemModal(props) {
  const {
    showAddModal, setShowAddModal, showEditModal, setShowEditModal,
    formData, setFormData, categories, suppliers, editingItem,
    handleAddItem, handleUpdateItem, getModalStyles, getModalContentStyles,
    currentRestaurant, loadInventoryData, error, inventoryItems, handleEditItem, onReceiveExisting, savingForm,
  } = props;
  const footerError = error ? <span style={{ flex: 1, alignSelf: 'center', color: '#b91c1c', fontSize: '13px', fontWeight: 600 }}>{error}</span> : null;

  const [addTab, setAddTab] = useState('manual');
  const [smartImportOpen, setSmartImportOpen] = useState(false);
  const [smartImportMode, setSmartImportMode] = useState('image');

  const isOpen = showAddModal || showEditModal;
  const isEdit = showEditModal && editingItem;

  const close = () => {
    isEdit ? setShowEditModal(false) : setShowAddModal(false);
    setAddTab('manual');
  };

  // For edit mode, render the simple form
  if (isEdit) {
    return (
      <ModalShell show={isOpen} onClose={close} title="Edit Inventory Item"
        getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
        footer={
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
            {footerError}
            <button style={secondaryBtn} onClick={close}>Cancel</button>
            <button style={{ ...primaryBtn, opacity: savingForm ? 0.6 : 1 }} disabled={!!savingForm} onClick={handleUpdateItem}>
              <FaSave /> {savingForm ? 'Saving…' : 'Update Item'}
            </button>
          </div>
        }>
        <ManualItemForm formData={formData} setFormData={setFormData} categories={categories} suppliers={suppliers} invSettings={props.invSettings} isEdit
          originalUnit={editingItem?.unit} originalStock={editingItem?.currentStock} />
      </ModalShell>
    );
  }

  // Add mode — tabbed interface
  const addTabs = [
    { id: 'manual', label: 'Manual', icon: FaPlus, desc: 'Add one item' },
    { id: 'invoice', label: 'Scan Invoice', icon: FaFileImage, desc: 'Upload photo' },
    { id: 'paste', label: 'Paste Text', icon: FaKeyboard, desc: 'Bulk import' },
  ];

  const handleOpenSmartImport = (mode) => {
    setSmartImportMode(mode);
    setSmartImportOpen(true);
  };

  return (
    <>
      <ModalShell show={isOpen} onClose={close} title="Add Inventory Items"
        getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
        footer={
          addTab === 'manual' ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              {footerError}
              <button style={secondaryBtn} onClick={close}>Cancel</button>
              <button style={primaryBtn} onClick={handleAddItem}>
                <FaSave /> Add Item
              </button>
            </div>
          ) : null
        }>
        {/* Tab bar */}
        <div style={{ display: 'flex', gap: '4px', marginBottom: '18px', backgroundColor: '#f1f5f9', borderRadius: '10px', padding: '3px' }}>
          {addTabs.map(tab => {
            const Icon = tab.icon;
            const isActive = addTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setAddTab(tab.id)}
                style={{
                  flex: 1, padding: '10px 12px', borderRadius: '8px', border: 'none',
                  background: isActive ? '#fff' : 'transparent',
                  color: isActive ? '#059669' : '#64748b',
                  fontSize: '13px', fontWeight: isActive ? 700 : 500, cursor: 'pointer',
                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px',
                  boxShadow: isActive ? '0 1px 4px rgba(0,0,0,0.1)' : 'none',
                  transition: 'all 0.2s',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <Icon size={12} /> {tab.label}
                </div>
                <span style={{ fontSize: '10px', color: isActive ? '#6b7280' : '#94a3b8', fontWeight: 400 }}>
                  {tab.desc}
                </span>
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        {addTab === 'manual' && (
          <ManualItemForm formData={formData} setFormData={setFormData} categories={categories} suppliers={suppliers} invSettings={props.invSettings} simple
            inventoryItems={inventoryItems}
            onAddStock={onReceiveExisting ? (it) => { close(); onReceiveExisting(it); } : null}
            onEditExisting={handleEditItem ? (it) => { close(); handleEditItem(it); } : null} />
        )}

        {addTab === 'invoice' && (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <div style={{
              width: '64px', height: '64px', borderRadius: '50%',
              background: 'linear-gradient(135deg, #0ea5e9, #38bdf8)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 16px',
            }}>
              <FaFileImage size={24} style={{ color: 'white' }} />
            </div>
            <h3 style={{ margin: '0 0 8px', fontSize: '16px', fontWeight: 700, color: '#1f2937' }}>
              Scan Supplier Invoice
            </h3>
            <p style={{ margin: '0 0 20px', fontSize: '13px', color: '#6b7280', lineHeight: 1.6, maxWidth: 400, marginLeft: 'auto', marginRight: 'auto' }}>
              Upload a photo of your supplier invoice or purchase bill. AI will extract all items with quantities, costs, and categories — ready for review.
            </p>
            <button
              onClick={() => handleOpenSmartImport('image')}
              style={{
                ...primaryBtn,
                padding: '14px 32px', fontSize: '14px',
                background: 'linear-gradient(135deg, #0ea5e9, #38bdf8)',
                boxShadow: '0 4px 12px rgba(14,165,233,0.3)',
              }}
            >
              <FaCloudUploadAlt size={16} /> Upload Invoice Photo
            </button>
          </div>
        )}

        {addTab === 'paste' && (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <div style={{
              width: '64px', height: '64px', borderRadius: '50%',
              background: 'linear-gradient(135deg, #8b5cf6, #a78bfa)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 16px',
            }}>
              <FaKeyboard size={24} style={{ color: 'white' }} />
            </div>
            <h3 style={{ margin: '0 0 8px', fontSize: '16px', fontWeight: 700, color: '#1f2937' }}>
              Bulk Import from Text
            </h3>
            <p style={{ margin: '0 0 20px', fontSize: '13px', color: '#6b7280', lineHeight: 1.6, maxWidth: 400, marginLeft: 'auto', marginRight: 'auto' }}>
              Paste your ingredient list, recipe, or menu data. AI will extract and categorize all items automatically.
            </p>
            <button
              onClick={() => handleOpenSmartImport('text')}
              style={{
                ...primaryBtn,
                padding: '14px 32px', fontSize: '14px',
                background: 'linear-gradient(135deg, #8b5cf6, #a78bfa)',
                boxShadow: '0 4px 12px rgba(139,92,246,0.3)',
              }}
            >
              <FaMagic size={14} /> Open Smart Import
            </button>
          </div>
        )}
      </ModalShell>

      {/* Smart Import Modal (opened from invoice/paste tabs) */}
      {smartImportOpen && currentRestaurant && (
        <SmartImportModalInline
          isOpen={smartImportOpen}
          onClose={() => setSmartImportOpen(false)}
          restaurantId={currentRestaurant.id}
          onSuccess={() => { loadInventoryData?.(); close(); }}
          initialMode={smartImportMode}
        />
      )}
    </>
  );
}

// ─── Add Supplier Modal ──────────────────────────────────────────────────────
function AddSupplierModal(props) {
  const {
    showAddSupplierModal, setShowAddSupplierModal,
    supplierFormData, setSupplierFormData, handleAddSupplier,
    editingSupplierId, closeSupplierModal, handleDeleteSupplier,
    getModalStyles, getModalContentStyles, savingForm, error, setError,
  } = props;
  const editing = !!editingSupplierId;
  useEffect(() => { if (showAddSupplierModal && setError) setError(null); }, [showAddSupplierModal]); // eslint-disable-line react-hooks/exhaustive-deps
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteTyped, setDeleteTyped] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [originalName, setOriginalName] = useState('');
  useEffect(() => {
    setDeleteOpen(false); setDeleteTyped(''); setDeleteError('');
    if (showAddSupplierModal && editingSupplierId) setOriginalName(supplierFormData.name || '');
  }, [showAddSupplierModal, editingSupplierId]); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (field, value) => setSupplierFormData({ ...supplierFormData, [field]: value });
  const close = () => (closeSupplierModal ? closeSupplierModal() : setShowAddSupplierModal(false));
  const nameMatches = deleteTyped.trim().toLowerCase() === String(originalName || '').trim().toLowerCase() && !!originalName;

  return (
    <ModalShell show={showAddSupplierModal} onClose={close} title={editing ? 'Edit Supplier' : 'Add Supplier'}
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={<ModalFooter error={showAddSupplierModal ? error : null} saving={!!savingForm} onCancel={close} onSave={handleAddSupplier} label={editing ? 'Save Changes' : 'Add Supplier'} />}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>Name *</label>
          <FocusInput value={supplierFormData.name} onChange={e => update('name', e.target.value)} placeholder="Supplier name" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Contact Person *</label>
          <FocusInput value={supplierFormData.contact} onChange={e => update('contact', e.target.value)} placeholder="Contact person" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Phone</label>
          <FocusInput value={supplierFormData.phone} onChange={e => update('phone', e.target.value)} placeholder="Phone number" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Email</label>
          <FocusInput type="email" value={supplierFormData.email} onChange={e => update('email', e.target.value)} placeholder="Email" />
        </div>
        <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
          <label style={labelStyle}>Address</label>
          <FocusTextarea value={supplierFormData.address} onChange={e => update('address', e.target.value)} placeholder="Address" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Payment Terms</label>
          <FocusSelect value={supplierFormData.paymentTerms} onChange={e => update('paymentTerms', e.target.value)}>
            <option value="">Select terms</option>
            <option value="Net 15">Net 15</option>
            <option value="Net 30">Net 30</option>
            <option value="Net 45">Net 45</option>
            <option value="Net 60">Net 60</option>
            <option value="COD">Cash on Delivery</option>
            <option value="Advance">Advance</option>
          </FocusSelect>
        </div>
        <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
          <label style={labelStyle}>Notes</label>
          <FocusTextarea value={supplierFormData.notes} onChange={e => update('notes', e.target.value)} placeholder="Notes" />
        </div>
        {!editing && (
          <div style={{ ...fieldWrap, gridColumn: '1 / -1', borderTop: '1px solid #f1f5f9', paddingTop: '14px' }}>
            <label style={labelStyle}>Opening balance (optional)</label>
            <div style={{ fontSize: '12px', color: '#64748b', marginBottom: '10px' }}>What was owed with this supplier when you started (from your old book). Leave empty if nothing.</div>
            <OpeningFields compact value={supplierFormData.opening || emptyOpening()} onChange={v => update('opening', v)} />
          </div>
        )}
        {editing && handleDeleteSupplier && (
          <div style={{ gridColumn: '1 / -1', borderTop: '1px solid #f1f5f9', paddingTop: '12px' }}>
            {!deleteOpen ? (
              <button type="button" onClick={() => setDeleteOpen(true)} style={{ background: 'none', border: 'none', padding: 0, color: '#9ca3af', fontSize: '12px', cursor: 'pointer', textDecoration: 'underline' }}>
                Delete this supplier…
              </button>
            ) : (
              <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '13px', color: '#991b1b', fontWeight: 600, marginBottom: '6px' }}>Delete {originalName}?</div>
                <div style={{ fontSize: '12px', color: '#7f1d1d', marginBottom: '8px' }}>Old bills and payments stay in your records. A supplier with unpaid bills can&apos;t be deleted. Type the supplier name to confirm:</div>
                <FocusInput value={deleteTyped} onChange={e => { setDeleteTyped(e.target.value); setDeleteError(''); }} placeholder={originalName} />
                {deleteError && <div role="alert" style={{ marginTop: '8px', fontSize: '12.5px', fontWeight: 600, color: '#b91c1c' }}>{deleteError}</div>}
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', marginTop: '10px' }}>
                  <button type="button" style={secondaryBtn} onClick={() => { setDeleteOpen(false); setDeleteTyped(''); setDeleteError(''); }}>Keep</button>
                  <button type="button" disabled={!nameMatches} onClick={async () => { const r = await handleDeleteSupplier(editingSupplierId); if (r && r.ok === false) setDeleteError(r.error); }}
                    style={{ ...primaryBtn, background: nameMatches ? '#dc2626' : '#fca5a5', cursor: nameMatches ? 'pointer' : 'not-allowed' }}>
                    <FaTrash /> Delete supplier
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  );
}

// ─── Add Purchase Order Modal ────────────────────────────────────────────────
function AddPurchaseOrderModal(props) {
  const {
    showAddPurchaseOrderModal, setShowAddPurchaseOrderModal,
    purchaseOrderFormData, setPurchaseOrderFormData,
    handleAddPurchaseOrder, addPurchaseOrderItem, removePurchaseOrderItem, updatePurchaseOrderItem,
    suppliers, inventoryItems, getModalStyles, getModalContentStyles, formatCurrency,
    editingPurchaseOrderId, resetPurchaseOrderForm, addLowStockToPO, savingForm, error, setError,
  } = props;
  const [lowStockNote, setLowStockNote] = useState('');
  useEffect(() => {
    if (!showAddPurchaseOrderModal) setLowStockNote('');
    else if (setError) setError(null);
  }, [showAddPurchaseOrderModal]); // eslint-disable-line react-hooks/exhaustive-deps

  const fmtMoney = formatCurrency || (n => `₹${(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
  const poGrandTotal = (purchaseOrderFormData.items || []).reduce(
    (sum, it) => sum + (parseFloat(it.quantity) || 0) * (parseFloat(it.unitPrice) || 0), 0);
  const isEditingPO = !!editingPurchaseOrderId;
  const closePOModal = () => { setShowAddPurchaseOrderModal(false); if (resetPurchaseOrderForm) resetPurchaseOrderForm(); };

  return (
    <ModalShell show={showAddPurchaseOrderModal} onClose={closePOModal} title={isEditingPO ? 'Edit Purchase Order' : 'Create Purchase Order'}
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={<ModalFooter error={showAddPurchaseOrderModal ? error : null} saving={!!savingForm} onCancel={closePOModal} onSave={handleAddPurchaseOrder} label={isEditingPO ? 'Update Order' : 'Create Order'} />}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>Supplier *</label>
          <FocusSelect value={purchaseOrderFormData.supplierId}
            onChange={e => setPurchaseOrderFormData({ ...purchaseOrderFormData, supplierId: e.target.value })}>
            <option value="">Select supplier</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Expected Delivery Date</label>
          <FocusInput type="date" value={purchaseOrderFormData.expectedDeliveryDate}
            onChange={e => setPurchaseOrderFormData({ ...purchaseOrderFormData, expectedDeliveryDate: e.target.value })} />
        </div>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>Items *</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {addLowStockToPO && !isEditingPO && (
              <button data-testid="po-add-low-stock" style={secondaryBtn} title="Add every item at or below its low-stock level"
                onClick={() => { const n = addLowStockToPO(); setLowStockNote(n ? `${n} low-stock item${n === 1 ? '' : 's'} added — check the quantities` : (purchaseOrderFormData.supplierId ? 'No other low-stock items for this supplier' : 'No other low-stock items')); }}>
                <FaExclamationTriangle /> Add low-stock items
              </button>
            )}
            <button style={secondaryBtn} onClick={addPurchaseOrderItem}><FaPlus /> Add Item</button>
          </div>
        </div>
        {lowStockNote && <div data-testid="po-low-stock-note" style={{ fontSize: 12, color: '#065f46', background: '#ecfdf5', borderRadius: 8, padding: '6px 10px', marginBottom: 10 }}>{lowStockNote}</div>}
        {purchaseOrderFormData.items.map((item, index) => {
          const selectedInv = inventoryItems.find(i => i.id === item.inventoryItemId);
          // Purchase unit the quantity is entered in (e.g. kg) — makes it clear the
          // operator is buying in kg even though the recipe consumes in grams.
          const purchaseUnit = selectedInv?.purchaseUnit || selectedInv?.unit || '';
          const lineTotal = (parseFloat(item.quantity) || 0) * (parseFloat(item.unitPrice) || 0);
          return (
            <div key={index} style={rowStyle}>
              <FocusSelect style={{ ...inputStyle, flex: 2 }} value={item.inventoryItemId}
                onChange={e => updatePurchaseOrderItem(index, 'inventoryItemId', e.target.value)}>
                <option value="">Select item</option>
                {inventoryItems.map(inv => <option key={inv.id} value={inv.id}>{inv.name}</option>)}
              </FocusSelect>
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
                <FocusInput style={inputStyle} type="number" min="0" step="any" placeholder="Qty"
                  value={item.quantity} onChange={e => updatePurchaseOrderItem(index, 'quantity', parseFloat(e.target.value) || 0)} />
                {purchaseUnit && <span style={{ fontSize: 10, color: '#6b7280', marginTop: 2 }}>in {purchaseUnit}</span>}
              </div>
              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" min="0" step="0.01"
                placeholder={purchaseUnit ? `Price / ${purchaseUnit}` : 'Unit price'}
                value={item.unitPrice} onChange={e => updatePurchaseOrderItem(index, 'unitPrice', parseFloat(e.target.value) || 0)} />
              <div style={{ flex: 1, textAlign: 'right', fontWeight: 600, fontSize: 13, color: '#111827', whiteSpace: 'nowrap', alignSelf: 'center' }}>
                {fmtMoney(lineTotal)}
              </div>
              {purchaseOrderFormData.items.length > 1 && (
                <button style={dangerBtn} onClick={() => removePurchaseOrderItem(index)}><FaTrash /></button>
              )}
            </div>
          );
        })}
        {/* Live order total so operators catch unit/price mistakes before saving */}
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'baseline', gap: 12, marginTop: 10, paddingTop: 10, borderTop: '1px solid #e5e7eb' }}>
          <span style={{ fontSize: 13, color: '#6b7280', fontWeight: 500 }}>Order Total</span>
          <span style={{ fontSize: 16, fontWeight: 700, color: '#065f46' }}>{fmtMoney(poGrandTotal)}</span>
        </div>
      </div>

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={purchaseOrderFormData.notes}
          onChange={e => setPurchaseOrderFormData({ ...purchaseOrderFormData, notes: e.target.value })} placeholder={isEditingPO ? 'Add a note (added to the order notes)' : 'Order notes'} />
      </div>
    </ModalShell>
  );
}

// ─── Recipe Form Body (shared between Add & Edit) ──────────────────────────
function RecipeFormBody({ recipeFormData, setRecipeFormData, inventoryItems,
  addRecipeIngredient, removeRecipeIngredient, updateRecipeIngredient,
  addRecipeInstruction, removeRecipeInstruction, updateRecipeInstruction,
  handleGenerateRecipeSteps, generatingSteps,
  handleGenerateFullRecipe, generatingFullRecipe, onQuickAddIngredientStock,
  recipes = [], editingRecipeId = null }) {

  const update = (field, value) => setRecipeFormData({ ...recipeFormData, [field]: value });

  return (
    <>
      {/* AI Generation Section — off: recipes are made by the owner only */}
      {SHOW_AI_RECIPE && handleGenerateFullRecipe && (
        <div style={{
          padding: '14px 16px', marginBottom: 16, borderRadius: 12,
          background: 'linear-gradient(135deg, #f0fdf4, #ecfdf5)',
          border: '1px solid #bbf7d0',
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: '#166534', marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
            <FaMagic size={11} /> AI Recipe Generator — Enter name & servings, then generate
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div style={{ flex: 2, minWidth: 180 }}>
              <label style={{ ...labelStyle, fontSize: 11, marginBottom: 4 }}>Recipe Name *</label>
              <FocusInput value={recipeFormData.name} onChange={e => update('name', e.target.value)} placeholder="e.g. Paneer Butter Masala" />
            </div>
            <div style={{ flex: 0, minWidth: 80, maxWidth: 100 }}>
              <label style={{ ...labelStyle, fontSize: 11, marginBottom: 4 }}>Servings</label>
              <FocusInput type="number" value={recipeFormData.servings} onChange={e => update('servings', parseInt(e.target.value) || 1)} placeholder="4" />
            </div>
            <button
              style={{
                ...secondaryBtn,
                background: recipeFormData.name ? 'linear-gradient(135deg, #059669, #10b981)' : '#d1d5db',
                color: recipeFormData.name ? '#fff' : '#9ca3af',
                cursor: recipeFormData.name ? 'pointer' : 'not-allowed',
                whiteSpace: 'nowrap', padding: '10px 18px', fontSize: 13,
                border: 'none', opacity: generatingFullRecipe ? 0.7 : 1,
                boxShadow: recipeFormData.name ? '0 2px 8px rgba(5,150,105,0.3)' : 'none',
              }}
              onClick={handleGenerateFullRecipe}
              disabled={!recipeFormData.name || generatingFullRecipe}
            >
              {generatingFullRecipe ? (
                <><span style={{ display: 'inline-block', width: 12, height: 12, border: '2px solid rgba(255,255,255,0.3)', borderTop: '2px solid #fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} /> Generating...</>
              ) : (
                <><FaMagic size={12} /> Generate with AI</>
              )}
            </button>
          </div>
          <div style={{ fontSize: 11, color: '#6b7280', marginTop: 6 }}>
            AI will fill category, description, ingredients (unmatched ones stay unlinked — link or add them to stock below), prep/cook time & instructions
          </div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        {!(SHOW_AI_RECIPE && handleGenerateFullRecipe) && (
          <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
            <label style={labelStyle}>Recipe Name *</label>
            <FocusInput value={recipeFormData.name} onChange={e => update('name', e.target.value)} placeholder="Recipe name" />
          </div>
        )}
        <div style={{ ...fieldWrap, gridColumn: '1 / -1' }}>
          <label style={labelStyle}>Description</label>
          <FocusTextarea value={recipeFormData.description} onChange={e => update('description', e.target.value)}
            placeholder="Full recipe description or method" style={{ ...inputStyle, minHeight: 80, resize: 'vertical' }} />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Category</label>
          <FocusInput value={recipeFormData.category} onChange={e => update('category', e.target.value)} placeholder="e.g. Tea Counter" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Servings</label>
          <FocusInput type="number" value={recipeFormData.servings} onChange={e => update('servings', parseInt(e.target.value) || 1)} />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Prep Time (min)</label>
          <FocusInput type="number" value={recipeFormData.prepTime} onChange={e => update('prepTime', parseInt(e.target.value) || 0)} />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Cook Time (min)</label>
          <FocusInput type="number" value={recipeFormData.cookTime} onChange={e => update('cookTime', parseInt(e.target.value) || 0)} />
        </div>
      </div>

      {/* Ingredients */}
      <div style={{ marginBottom: 16, marginTop: 8 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>Ingredients *</label>
          <button style={secondaryBtn} onClick={addRecipeIngredient}><FaPlus /> Add Ingredient</button>
        </div>
        {recipeFormData.ingredients.map((ing, index) => {
          const isSubRecipe = ing.type === 'recipe';
          const availableRecipes = recipes.filter(r => (r._id || r.id) !== editingRecipeId);
          // An ingredient the AI/import proposed but that isn't linked to a real stock item yet.
          // Covers both the client-side import flag (_unmatched) and persisted name-only lines
          // (unmapped:true / no inventoryItemId) that the backend now produces.
          const needsLink = !isSubRecipe && !ing.inventoryItemId && (ing.unmapped || ing._unmatched);
          return (
          <div key={index}>
            <div style={rowStyle}>
              {/* Type toggle */}
              <FocusSelect style={{ ...inputStyle, flex: 0, minWidth: 80, maxWidth: 90, fontSize: 12,
                ...(isSubRecipe ? { borderColor: '#c4b5fd', backgroundColor: '#f5f3ff' } : {}) }}
                value={ing.type || 'inventory'}
                onChange={e => updateRecipeIngredient(index, 'type', e.target.value)}>
                <option value="inventory">Item</option>
                <option value="recipe">Recipe</option>
              </FocusSelect>

              {isSubRecipe ? (
                /* Sub-recipe dropdown */
                <FocusSelect style={{ ...inputStyle, flex: 2, borderColor: '#c4b5fd', backgroundColor: '#f5f3ff' }}
                  value={ing.subRecipeId || ''}
                  onChange={e => updateRecipeIngredient(index, 'subRecipeId', e.target.value)}>
                  <option value="">Select recipe</option>
                  {availableRecipes.map(r => <option key={r._id || r.id} value={r._id || r.id}>{r.name}</option>)}
                </FocusSelect>
              ) : (
                /* Inventory item dropdown — this IS the "link to stock" control */
                <FocusSelect style={{ ...inputStyle, flex: 2, ...(needsLink ? { borderColor: '#f59e0b', backgroundColor: '#fffbeb' } : {}) }}
                  value={ing.inventoryItemId || ''}
                  onChange={e => updateRecipeIngredient(index, 'inventoryItemId', e.target.value)}>
                  <option value="">{needsLink ? `⚠ ${ing.inventoryItemName || 'Link to stock…'}` : 'Select item'}</option>
                  {inventoryItems.map(inv => <option key={inv.id} value={inv.id}>{inv.name}</option>)}
                </FocusSelect>
              )}

              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" placeholder={isSubRecipe ? 'Servings' : 'Qty'}
                value={ing.quantity} onChange={e => updateRecipeIngredient(index, 'quantity', parseFloat(e.target.value) || 0)} />

              {isSubRecipe ? (
                <span style={{ flex: 0.8, fontSize: 12, color: '#7c3aed', fontWeight: 600, alignSelf: 'center', textAlign: 'center', minWidth: 60 }}>servings</span>
              ) : (
                <FocusSelect style={{ ...inputStyle, flex: 1 }} value={ing.unit}
                  onChange={e => updateRecipeIngredient(index, 'unit', e.target.value)}>
                  <option value="">Unit</option>
                  {units.map(u => <option key={u} value={u}>{u}</option>)}
                </FocusSelect>
              )}

            {recipeFormData.ingredients.length > 1 && (
              <button style={dangerBtn} onClick={() => removeRecipeIngredient(index)}><FaTrash /></button>
            )}
            </div>
            {(() => {
              // Recipe unit that can't become the stock item's unit → selling won't reduce that item.
              const linked = !isSubRecipe && ing.inventoryItemId ? inventoryItems.find(i => i.id === ing.inventoryItemId) : null;
              if (!linked || !ing.unit || !linked.unit || convertForItem(1, ing.unit, linked) != null) return null;
              return (
                <div data-testid="recipe-unit-mismatch" style={{ fontSize: 11, color: '#b45309', marginTop: 2, marginBottom: 4, paddingLeft: 4 }}>
                  {linked.name} is counted in {linked.unit} — “{ing.unit}” won&apos;t reduce its stock. Pick {linked.unit}, or set “1 {linked.unit} = … {ing.unit}” on the item (Stock → Edit → More options).
                </div>
              );
            })()}
            {needsLink && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11, color: '#d97706', marginTop: 2, marginBottom: 4, paddingLeft: 4 }}>
                <span>Not linked to stock — pick a matching item above{onQuickAddIngredientStock ? ', or' : '.'}</span>
                {onQuickAddIngredientStock && (
                  <button type="button"
                    onClick={() => onQuickAddIngredientStock(index)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 600,
                      color: '#b45309', background: '#fff7ed', border: '1px solid #fdba74',
                      borderRadius: 6, padding: '3px 8px', cursor: 'pointer' }}
                    title={`Create "${ing.inventoryItemName}" as a stock item and link it`}>
                    <FaPlus size={9} /> Add &quot;{ing.inventoryItemName}&quot; to stock
                  </button>
                )}
              </div>
            )}
          </div>
          );
        })}
      </div>

      {/* Instructions */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>Instructions</label>
          <div style={{ display: 'flex', gap: 8 }}>
            {handleGenerateRecipeSteps && recipeFormData.name && (
              <button
                style={{ ...secondaryBtn, background: 'linear-gradient(135deg, #7c3aed, #a855f7)', color: '#fff' }}
                onClick={handleGenerateRecipeSteps}
                disabled={generatingSteps}
              >
                {generatingSteps ? (
                  <><span style={{ display: 'inline-block', width: 12, height: 12, border: '2px solid rgba(255,255,255,0.3)', borderTop: '2px solid #fff', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} /> Generating...</>
                ) : (
                  <><FaMagic size={12} /> AI Generate Steps</>
                )}
              </button>
            )}
            <button style={secondaryBtn} onClick={addRecipeInstruction}><FaPlus /> Add Step</button>
          </div>
        </div>
        {recipeFormData.instructions.map((inst, index) => (
          <div key={index} style={{ ...rowStyle, alignItems: 'flex-start' }}>
            <span style={{ fontWeight: 700, color: '#059669', minWidth: 28, paddingTop: 14, fontSize: 14 }}>
              {index + 1}.
            </span>
            <FocusTextarea style={{ ...inputStyle, flex: 1, minHeight: 60 }} value={inst}
              onChange={e => updateRecipeInstruction(index, e.target.value)} placeholder={`Step ${index + 1}`} />
            {recipeFormData.instructions.length > 1 && (
              <button style={{ ...dangerBtn, marginTop: 10 }} onClick={() => removeRecipeInstruction(index)}><FaTrash /></button>
            )}
          </div>
        ))}
      </div>

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={recipeFormData.notes} onChange={e => update('notes', e.target.value)} placeholder="Additional notes" />
      </div>
    </>
  );
}

// ─── Add Recipe Modal (Portal) ──────────────────────────────────────────────
function AddRecipeModal(props) {
  const {
    showAddRecipeModal, setShowAddRecipeModal,
    recipeFormData, setRecipeFormData,
    handleAddRecipe, addRecipeIngredient, removeRecipeIngredient, updateRecipeIngredient,
    addRecipeInstruction, removeRecipeInstruction, updateRecipeInstruction,
    inventoryItems, isMobile,
    handleGenerateRecipeSteps, generatingSteps,
    handleGenerateFullRecipe, generatingFullRecipe,
    loading, error,
  } = props;

  if (!showAddRecipeModal || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        zIndex: 10002, padding: 20, overflowY: 'auto',
      }}
      onClick={e => { if (e.target === e.currentTarget) setShowAddRecipeModal(false); }}
    >
      <div style={{
        backgroundColor: 'white', borderRadius: 14,
        boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
        width: '100%', maxWidth: isMobile ? '500px' : '820px',
        marginTop: 20, marginBottom: 20,
        display: 'flex', flexDirection: 'column', maxHeight: '90vh',
        overflow: 'hidden',
      }}>
        <div style={{
          background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
          padding: '16px 20px', borderRadius: '14px 14px 0 0',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexShrink: 0,
        }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'white' }}>Add Recipe</h2>
          <button onClick={() => setShowAddRecipeModal(false)} style={{
            background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white',
            cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex',
            alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(10px)',
          }}>
            <FaTimes size={14} />
          </button>
        </div>
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          <RecipeFormBody
            recipeFormData={recipeFormData} setRecipeFormData={setRecipeFormData}
            inventoryItems={inventoryItems}
            addRecipeIngredient={addRecipeIngredient} removeRecipeIngredient={removeRecipeIngredient}
            updateRecipeIngredient={updateRecipeIngredient}
            addRecipeInstruction={addRecipeInstruction} removeRecipeInstruction={removeRecipeInstruction}
            updateRecipeInstruction={updateRecipeInstruction}
            handleGenerateRecipeSteps={handleGenerateRecipeSteps} generatingSteps={generatingSteps}
            handleGenerateFullRecipe={handleGenerateFullRecipe} generatingFullRecipe={generatingFullRecipe}
            onQuickAddIngredientStock={props.quickAddIngredientStock}
            recipes={props.recipes || []} editingRecipeId={props.editingRecipe?._id || props.editingRecipe?.id || null}
          />
        </div>
        {error && (
          <div style={{
            margin: '0 20px', padding: '10px 14px', backgroundColor: '#fef2f2',
            border: '1px solid #fecaca', borderRadius: 8, color: '#dc2626',
            fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <span style={{ fontSize: 15 }}>⚠</span> {error}
          </div>
        )}
        <div style={{ padding: '14px 20px', borderTop: '1px solid #e5e7eb', backgroundColor: 'white', flexShrink: 0, display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button style={secondaryBtn} onClick={() => setShowAddRecipeModal(false)}>Cancel</button>
          <button style={{ ...primaryBtn, opacity: loading ? 0.6 : 1, pointerEvents: loading ? 'none' : 'auto' }} onClick={handleAddRecipe} disabled={loading}>{loading ? 'Creating...' : <><FaSave /> Create Recipe</>}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Quick Stock Update Modal ────────────────────────────────────────────────
function QuickStockModal(props) {
  const {
    showQuickStockModal, setShowQuickStockModal,
    inventoryItems, handleQuickStockUpdate,
    quickStockItems, setQuickStockItems,
    getModalStyles, getModalContentStyles, savingForm: loading, error, setError,
  } = props;

  const [filter, setFilter] = useState('');
  const [batchInfo, setBatchInfo] = useState({}); // { [itemId]: { mfgDate, expiryDays } }
  const [typed, setTyped] = useState({}); // { [itemId]: text as typed } — so "2.5", "-" and "" can be typed
  // Fresh each time it opens (it stays mounted while hidden).
  useEffect(() => { if (showQuickStockModal) { setBatchInfo({}); setTyped({}); if (setError) setError(null); } }, [showQuickStockModal]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rows that were saved (removed from the pending list after a partial failure) stop showing their typed number.
  useEffect(() => {
    setTyped(t => {
      const keep = {}; let changed = false;
      for (const [id, v] of Object.entries(t)) { if (quickStockItems.some(q => q.itemId === id)) keep[id] = v; else changed = true; }
      return changed ? keep : t;
    });
  }, [quickStockItems]);

  const getAdjustment = (itemId) => {
    const entry = quickStockItems.find(q => q.itemId === itemId);
    return entry ? entry.adjustment : 0;
  };

  const setAdjustment = (itemId, adjustment) => {
    const existing = quickStockItems.filter(q => q.itemId !== itemId);
    if (adjustment !== 0) {
      existing.push({ itemId, adjustment, ...(batchInfo[itemId] || {}) });
    }
    setQuickStockItems(existing);
  };

  const adjustBy = (itemId, delta) => {
    const newAdj = Math.round((getAdjustment(itemId) + delta) * 10000) / 10000;
    setTyped(t => { const n = { ...t }; delete n[itemId]; return n; });
    setAdjustment(itemId, newAdj);
  };

  const typeAdjustment = (itemId, text) => {
    setTyped(t => ({ ...t, [itemId]: text }));
    // "2,5" (decimal comma) → 2.5; "1,000" (thousands) → 1000.
    const raw = String(text).trim();
    const norm = /^-?\d+,\d{1,2}$/.test(raw) ? raw.replace(',', '.') : raw.replace(/,/g, '');
    const n = parseFloat(norm);
    setAdjustment(itemId, Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0);
  };

  const updateBatchInfo = (itemId, field, value) => {
    const updated = { ...batchInfo, [itemId]: { ...(batchInfo[itemId] || {}), [field]: value } };
    setBatchInfo(updated);
    // Also update in quickStockItems if already has adjustment
    const adj = getAdjustment(itemId);
    if (adj !== 0) {
      const existing = quickStockItems.filter(q => q.itemId !== itemId);
      existing.push({ itemId, adjustment: adj, ...updated[itemId] });
      setQuickStockItems(existing);
    }
  };

  const changedCount = quickStockItems.filter(q => q.adjustment !== 0).length;
  const filteredItems = inventoryItems.filter(item =>
    item.name?.toLowerCase().includes(filter.toLowerCase())
  );

  const handleClose = () => {
    setShowQuickStockModal(false);
    setQuickStockItems([]);
    setBatchInfo({});
    setTyped({});
  };

  return (
    <ModalShell show={showQuickStockModal} onClose={handleClose} title="Quick Stock Update"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          {error ? <span style={{ flex: 1, alignSelf: 'center', color: '#b91c1c', fontSize: '13px', fontWeight: 600 }}>{error}</span> : null}
          <button style={secondaryBtn} onClick={handleClose}>Cancel</button>
          <button style={{ ...primaryBtn, opacity: changedCount === 0 || loading ? 0.5 : 1 }}
            disabled={changedCount === 0 || loading}
            onClick={() => { handleQuickStockUpdate(quickStockItems.filter(q => q.adjustment !== 0)); }}>
            <FaSave /> {loading ? 'Saving…' : <>Save All Changes {changedCount > 0 && `(${changedCount})`}</>}
          </button>
        </div>
      }>
      <p style={{ color: '#6b7280', fontSize: '14px', marginBottom: '16px', marginTop: '-8px' }}>
        Type how much to <b>add (+)</b> or <b>take off (−)</b> — not the new total. To set what you counted on the shelf, use <b>Stock Count</b>.
      </p>

      <div style={{ marginBottom: '16px' }}>
        <FocusInput value={filter} onChange={e => setFilter(e.target.value)} placeholder="Search items..." />
      </div>

      <div style={{ maxHeight: '400px', overflowY: 'auto', marginBottom: '16px' }}>
        {filteredItems.length === 0 && (
          <p style={{ textAlign: 'center', color: '#9ca3af', padding: '32px 0' }}>No items found</p>
        )}
        {filteredItems.map(item => {
          const adj = getAdjustment(item.id);
          const hasChange = adj !== 0;
          const newStock = Math.max(0, (item.currentStock || 0) + adj);
          const info = batchInfo[item.id] || {};
          return (
            <div key={item.id} style={{
              borderRadius: '12px', marginBottom: '8px',
              backgroundColor: hasChange ? '#ecfdf5' : '#f9fafb',
              border: hasChange ? '1px solid #a7f3d0' : '1px solid transparent',
              transition: 'all 0.2s', overflow: 'hidden',
            }}>
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '12px 16px',
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontWeight: 600, fontSize: '14px', color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {item.name}
                    </span>
                  </div>
                  <div style={{ fontSize: '12px', color: '#6b7280', marginTop: '2px' }}>
                    Current: {item.currentStock || 0} {item.unit || ''}
                    {hasChange && (
                      <span style={{ color: '#059669', fontWeight: 600, marginLeft: '8px' }}>
                        New: {fmtQty(newStock)} {item.unit || ''}
                      </span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                  <button onClick={() => adjustBy(item.id, -1)} style={{
                    width: '36px', height: '36px', borderRadius: '10px', border: 'none',
                    backgroundColor: '#fee2e2', color: '#ef4444', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px'
                  }}><FaMinus /></button>
                  <input type="text" inputMode="decimal" value={typed[item.id] !== undefined ? typed[item.id] : adj} onChange={e => typeAdjustment(item.id, e.target.value)}
                    style={{
                      width: '60px', textAlign: 'center', padding: '8px 4px', borderRadius: '8px',
                      border: '1px solid #e5e7eb', fontSize: '14px', fontWeight: 600, outline: 'none'
                    }}
                    onFocus={e => { e.target.style.borderColor = '#059669'; }}
                    onBlur={e => { e.target.style.borderColor = '#e5e7eb'; }}
                  />
                  <button onClick={() => adjustBy(item.id, 1)} style={{
                    width: '36px', height: '36px', borderRadius: '10px', border: 'none',
                    backgroundColor: '#d1fae5', color: '#059669', cursor: 'pointer',
                    display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '14px'
                  }}><FaPlus /></button>
                </div>
              </div>
              {/* Batch info row — mfg date & expiry days (always visible when adding stock) */}
              {adj > 0 && (
                <div style={{
                  padding: '8px 16px 12px', borderTop: '1px solid #e5e7eb',
                  display: 'flex', gap: '12px', alignItems: 'center', backgroundColor: '#f0fdf4',
                }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '10px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Mfg Date</label>
                    <input type="date" value={info.mfgDate || ''}
                      onChange={e => updateBatchInfo(item.id, 'mfgDate', e.target.value)}
                      style={{
                        width: '100%', padding: '6px 8px', borderRadius: '8px',
                        border: '1px solid #d1d5db', fontSize: '12px', outline: 'none', marginTop: '2px',
                      }}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '10px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Expiry (days)</label>
                    <input type="number" value={info.expiryDays || ''} placeholder="e.g. 30"
                      onChange={e => updateBatchInfo(item.id, 'expiryDays', parseInt(e.target.value) || '')}
                      style={{
                        width: '100%', padding: '6px 8px', borderRadius: '8px',
                        border: '1px solid #d1d5db', fontSize: '12px', outline: 'none', marginTop: '2px',
                      }}
                    />
                  </div>
                  {info.mfgDate && info.expiryDays && (
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '10px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.03em' }}>Expires On</label>
                      <div style={{ fontSize: '12px', fontWeight: 600, color: '#dc2626', marginTop: '6px' }}>
                        {new Date(new Date(info.mfgDate).getTime() + info.expiryDays * 86400000).toLocaleDateString()}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </ModalShell>
  );
}

// ─── Add GRN Modal ───────────────────────────────────────────────────────────
// Record goods that actually arrived against a purchase order: partial deliveries, rejected
// (damaged) quantity, and batch # / expiry so perishables rotate first-expiry-first-out.
// Accepted quantity is added to stock; the PO moves to "partially received" / "received".
const GRN_OPEN_STATUSES = ['approved', 'sent', 'partially_received'];

function AddGRNModal(props) {
  const {
    showAddGRNModal, setShowAddGRNModal,
    grnFormData, setGrnFormData,
    purchaseOrders, grns = [], handleCreateGRN, savingGRN, error, setError,
    getModalStyles, getModalContentStyles
  } = props;

  // Only POs that can still receive goods. A PO already received with the Receive button has its
  // stock added — a GRN there would add it twice (the server refuses it too).
  const openPOs = (purchaseOrders || []).filter(po =>
    GRN_OPEN_STATUSES.includes(po.status) && !(po.stockReceived && !po.receivedViaGrn));

  // Quantity already received per item on earlier GRNs of this PO (partial deliveries).
  const receivedBefore = (poId) => {
    const map = {};
    grns.filter(g => g.purchaseOrderId === poId).forEach(g => (g.items || []).forEach(i => {
      if (i.inventoryItemId) map[i.inventoryItemId] = (map[i.inventoryItemId] || 0) + (parseFloat(i.receivedQuantity) || 0);
    }));
    return map;
  };

  const handlePOChange = (poId) => {
    if (setError) setError(null);
    const po = openPOs.find(p => p.id === poId);
    const before = receivedBefore(poId);
    setGrnFormData({
      purchaseOrderId: poId,
      items: (po?.items || []).filter(item => item.inventoryItemId).map(item => {
        const ordered = parseFloat(item.quantity) || 0;
        const prev = before[item.inventoryItemId] || 0;
        const remaining = Math.max(0, Math.round((ordered - prev) * 1000) / 1000);
        return {
          inventoryItemId: item.inventoryItemId,
          inventoryItemName: item.inventoryItemName || item.name || 'Item',
          unit: item.purchaseUnit || item.unit || '',
          orderedQuantity: ordered,
          previouslyReceived: prev,
          receivedQuantity: remaining,
          rejectedQuantity: 0,
          batchNumber: '',
          expiryDate: '',
        };
      }),
      notes: ''
    });
  };

  const setLine = (index, patch) => {
    const items = [...grnFormData.items];
    items[index] = { ...items[index], ...patch };
    setGrnFormData({ ...grnFormData, items });
  };

  const close = () => { if (!savingGRN) setShowAddGRNModal(false); };
  const cell = { ...inputStyle, padding: '8px 10px', fontSize: '13px' };
  const small = { fontSize: '11px', color: '#64748b', marginBottom: '4px', fontWeight: 600 };

  return (
    <ModalShell show={showAddGRNModal} onClose={close} title="Record Goods Received"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          {error && <span style={{ flex: '1 1 200px', fontSize: '12.5px', color: '#b91c1c' }}>{error}</span>}
          <button style={secondaryBtn} onClick={close} disabled={savingGRN}>Cancel</button>
          <button style={{ ...primaryBtn, opacity: savingGRN || !grnFormData.purchaseOrderId ? 0.6 : 1 }}
            disabled={savingGRN || !grnFormData.purchaseOrderId}
            onClick={() => handleCreateGRN && handleCreateGRN()}>
            <FaSave /> {savingGRN ? 'Saving…' : 'Save & add to stock'}
          </button>
        </div>
      }>
      <div data-testid="grn-help" style={{ marginBottom: 12, padding: '9px 12px', borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', fontSize: 12.5, color: '#065f46' }}>
        This adds the accepted goods to stock now. When you later enter this supplier&apos;s bill, untick “Add these items to stock” so they are not added twice.
      </div>
      <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '10px', padding: '10px 12px', fontSize: '12.5px', color: '#166534', marginBottom: '14px', lineHeight: 1.5 }}>
        Enter what actually arrived. <b>Accepted</b> quantity (received − rejected) is added to stock.
        Short delivery? Save now and record the rest later — the order stays <b>partially received</b>.
        Add a batch # or expiry for perishables so the oldest stock is used first.
      </div>

      <div style={fieldWrap}>
        <label style={labelStyle}>Purchase Order *</label>
        <FocusSelect value={grnFormData.purchaseOrderId} onChange={e => handlePOChange(e.target.value)}>
          <option value="">Select purchase order</option>
          {openPOs.map(po => (
            <option key={po.id} value={po.id}>
              {po.orderNumber || `PO #${po.id?.slice(-6)}`} - {po.supplierName || 'Supplier'}{po.status === 'partially_received' ? ' (partly received)' : ''}
            </option>
          ))}
        </FocusSelect>
        {openPOs.length === 0 && (
          <div style={{ fontSize: '12px', color: '#64748b', marginTop: '6px' }}>
            No orders waiting for delivery. A purchase order must be approved or sent first.
          </div>
        )}
      </div>

      {grnFormData.items.length > 0 && (
        <div style={{ marginBottom: '16px' }}>
          <label style={labelStyle}>Items</label>
          {grnFormData.items.map((item, index) => {
            const received = parseFloat(item.receivedQuantity) || 0;
            const rejected = Math.min(parseFloat(item.rejectedQuantity) || 0, received);
            const accepted = Math.max(0, received - rejected);
            return (
              <div key={item.inventoryItemId || index} style={{ border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px', marginBottom: '10px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap', marginBottom: '8px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600, color: '#0f172a' }}>{item.inventoryItemName}</span>
                  <span style={{ fontSize: '12px', color: '#64748b' }}>
                    Ordered {fmtQty(item.orderedQuantity)} {item.unit}
                    {item.previouslyReceived > 0 && <> · already received {fmtQty(item.previouslyReceived)}</>}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '8px' }}>
                  <div>
                    <div style={small}>Received</div>
                    <FocusInput style={cell} type="number" value={item.receivedQuantity}
                      onChange={e => setLine(index, { receivedQuantity: e.target.value })} />
                  </div>
                  <div>
                    <div style={small}>Rejected</div>
                    <FocusInput style={cell} type="number" value={item.rejectedQuantity}
                      onChange={e => setLine(index, { rejectedQuantity: e.target.value })} />
                  </div>
                  <div>
                    <div style={small}>Batch # (optional)</div>
                    <FocusInput style={cell} value={item.batchNumber}
                      onChange={e => setLine(index, { batchNumber: e.target.value })} />
                  </div>
                  <div>
                    <div style={small}>Expiry (optional)</div>
                    <FocusInput style={cell} type="date" value={item.expiryDate}
                      onChange={e => setLine(index, { expiryDate: e.target.value })} />
                  </div>
                </div>
                <div style={{ fontSize: '12px', color: accepted > 0 ? '#047857' : '#94a3b8', marginTop: '6px' }}>
                  {accepted > 0 ? `+${fmtQty(accepted)} ${item.unit} will be added to stock` : 'Nothing added for this item'}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={grnFormData.notes || ''} onChange={e => setGrnFormData({ ...grnFormData, notes: e.target.value })} placeholder="e.g. 2 packets damaged, rest short — coming tomorrow" />
      </div>
    </ModalShell>
  );
}

// ─── Add Requisition Modal ───────────────────────────────────────────────────
function AddRequisitionModal(props) {
  const {
    showAddRequisitionModal, setShowAddRequisitionModal,
    requisitionFormData, setRequisitionFormData,
    inventoryItems, getModalStyles, getModalContentStyles,
    handleCreateRequisition, savingRequisition, error, setError
  } = props;
  const close = () => { if (!savingRequisition) { setShowAddRequisitionModal(false); if (setError) setError(null); } };

  const addItem = () => {
    setRequisitionFormData({
      ...requisitionFormData,
      items: [...requisitionFormData.items, { inventoryItemId: '', quantity: '' }]
    });
  };

  const removeItem = (index) => {
    setRequisitionFormData({
      ...requisitionFormData,
      items: requisitionFormData.items.filter((_, i) => i !== index)
    });
  };

  const updateItem = (index, field, value) => {
    const newItems = [...requisitionFormData.items];
    newItems[index] = { ...newItems[index], [field]: value };
    setRequisitionFormData({ ...requisitionFormData, items: newItems });
  };

  return (
    <ModalShell show={showAddRequisitionModal} onClose={close} title="Add Purchase Requisition"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={<ModalFooter error={error} saving={savingRequisition} onCancel={close} onSave={() => handleCreateRequisition && handleCreateRequisition()} label="Create Requisition" />}>
      <div data-testid="requisition-help" style={{ marginBottom: 12, padding: '9px 12px', borderRadius: 10, background: '#eff6ff', border: '1px solid #bfdbfe', fontSize: 12.5, color: '#1e3a8a' }}>
        A request only — stock and orders don&apos;t change. A manager approves it, then creates the purchase order.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>Priority</label>
          <FocusSelect value={requisitionFormData.priority} onChange={e => setRequisitionFormData({ ...requisitionFormData, priority: e.target.value })}>
            <option value="low">Low</option>
            <option value="medium">Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Reason</label>
          <FocusInput value={requisitionFormData.reason} onChange={e => setRequisitionFormData({ ...requisitionFormData, reason: e.target.value })} placeholder="Reason" />
        </div>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>Items Needed</label>
          <button style={secondaryBtn} onClick={addItem}><FaPlus /> Add Item</button>
        </div>
        {requisitionFormData.items.map((item, index) => {
          const inv = inventoryItems.find(i => i.id === item.inventoryItemId);
          return (
          <div key={index} style={{ marginBottom: '10px' }}>
            <div style={rowStyle}>
              <FocusSelect style={{ ...inputStyle, flex: 2 }} value={item.inventoryItemId}
                onChange={e => updateItem(index, 'inventoryItemId', e.target.value)}>
                <option value="">Select item</option>
                {inventoryItems.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
              </FocusSelect>
              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" placeholder={inv?.unit ? `Qty (${inv.unit})` : 'Qty'}
                value={item.quantity} onChange={e => updateItem(index, 'quantity', e.target.value)} />
              <button style={dangerBtn} onClick={() => removeItem(index)}><FaTrash /></button>
            </div>
            {inv && (
              <div style={{ fontSize: '11.5px', marginTop: '3px', color: '#64748b' }}>In stock: {fmtQty(inv.currentStock)} {inv.unit || ''}</div>
            )}
          </div>
          );
        })}
        {requisitionFormData.items.length === 0 && (
          <p style={{ textAlign: 'center', color: '#9ca3af', padding: '20px', fontSize: '14px' }}>No items added yet</p>
        )}
      </div>

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={requisitionFormData.notes} onChange={e => setRequisitionFormData({ ...requisitionFormData, notes: e.target.value })} placeholder="Notes" />
      </div>
    </ModalShell>
  );
}

// ─── Add Invoice Modal ───────────────────────────────────────────────────────
function AddInvoiceModal(props) {
  const {
    showAddInvoiceModal, setShowAddInvoiceModal,
    invoiceFormData, setInvoiceFormData,
    handleInvoiceOCR, processingInvoiceOCR, invoiceFileInputRef,
    handleSaveInvoice, savingInvoice, invoiceError, setInvoiceError, currentRestaurant, createStockFromScan, creatingStockLine,
    suppliers, inventoryItems, getModalStyles, getModalContentStyles, invSettings
  } = props;
  const fixedUnits = invSettings?.fixedUnits === true; // Inventory → Categories & units: one fixed unit per item

  const update = (field, value) => { setInvoiceFormData({ ...invoiceFormData, [field]: value }); if (invoiceError && setInvoiceError) setInvoiceError(null); };
  // Kenya restaurants record the KRA (eTIMS) invoice number printed on the supplier's invoice.
  const cs = currentRestaurant?.currencySettings || {};
  const isKenya = cs.countryCode === 'KE' || cs.currencyCode === 'KES' || currentRestaurant?.currency === 'KES' || !!currentRestaurant?.etimsConfig?.enabled || !!invoiceFormData.kraInvoiceNumber;
  const close = () => { setShowAddInvoiceModal(false); if (setInvoiceError) setInvoiceError(null); };

  const addItem = () => {
    setInvoiceFormData({
      ...invoiceFormData,
      // Qty starts empty — a ready-made "1" was saved as-is for bills of many kg (MFC 11 Dec).
      items: [...invoiceFormData.items, { inventoryItemId: '', quantity: '', unitPrice: 0 }]
    });
  };

  const removeItem = (index) => {
    setInvoiceFormData({
      ...invoiceFormData,
      items: invoiceFormData.items.filter((_, i) => i !== index)
    });
  };

  const updateItem = (index, field, value) => {
    const newItems = [...invoiceFormData.items];
    newItems[index] = { ...newItems[index], [field]: value };
    setInvoiceFormData({ ...invoiceFormData, items: newItems });
  };
  const patchItem = (index, patch) => {
    const newItems = [...invoiceFormData.items];
    newItems[index] = { ...newItems[index], ...patch };
    setInvoiceFormData({ ...invoiceFormData, items: newItems });
    if (invoiceError && setInvoiceError) setInvoiceError(null);
  };
  const round2 = (n) => Math.round(n * 100) / 100;
  // Qty / rate / amount stay in step: amount = qty × rate; typing the amount works out the rate.
  const setQty = (index, item, v) => {
    const q = parseFloat(v) || 0; const r = parseFloat(item.unitPrice) || 0;
    patchItem(index, { quantity: v, ...(r > 0 ? { amount: round2(q * r) } : (item.amount !== undefined && q > 0 ? { unitPrice: round2((parseFloat(item.amount) || 0) / q) } : {})) });
  };
  const setRate = (index, item, v) => {
    const q = parseFloat(item.quantity) || 0;
    patchItem(index, { unitPrice: v, amount: round2(q * (parseFloat(v) || 0)) });
  };
  const setAmount = (index, item, v) => {
    const q = parseFloat(item.quantity) || 0;
    patchItem(index, { amount: v, ...(q > 0 ? { unitPrice: round2((parseFloat(v) || 0) / q) } : {}) });
  };
  const linesTotal = round2((invoiceFormData.items || []).reduce((s, it) => s + invoiceLineAmount(it), 0));
  const billTotal = parseFloat(invoiceFormData.totalAmount) || 0;
  const linesOver = billTotal > 0 && linesTotal > billTotal * 1.02 + 1;
  const linesShort = billTotal > 0 && linesTotal > 0 && linesTotal < billTotal * 0.7;
  const money = (n) => (Number(n) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  return (
    <ModalShell show={showAddInvoiceModal} onClose={close} title="Add Supplier Invoice"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button style={secondaryBtn} onClick={close}>Cancel</button>
          <button style={{ ...primaryBtn, ...(savingInvoice ? { opacity: 0.6, cursor: 'not-allowed' } : {}) }} onClick={handleSaveInvoice} disabled={!!savingInvoice}>
            <FaSave /> {savingInvoice ? 'Saving…' : 'Save Invoice'}
          </button>
        </div>
      }>

      <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: '#f0fdf4', borderRadius: '12px', border: '1px solid #bbf7d0' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <button style={{ ...primaryBtn, padding: '12px 20px' }}
            disabled={processingInvoiceOCR}
            onClick={() => invoiceFileInputRef?.current?.click()}>
            <FaCamera /> {processingInvoiceOCR ? 'Scanning...' : 'Scan Invoice (OCR)'}
          </button>
          <span style={{ fontSize: '13px', color: '#6b7280' }}>Upload a photo to auto-fill fields</span>
        </div>
        <input ref={invoiceFileInputRef} type="file" accept="image/*" style={{ display: 'none' }}
          onChange={e => { if (e.target.files[0]) handleInvoiceOCR(e.target.files[0]); e.target.value = ''; }} />
      </div>

      {invoiceError && (
        <div role="alert" style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#991b1b', fontSize: '14px', fontWeight: 600 }}>
          {invoiceError}
        </div>
      )}
      {invoiceFormData.scanned && !invoiceError && (
        <div style={{ marginBottom: '16px', padding: '12px 14px', borderRadius: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', fontSize: '13.5px', lineHeight: 1.5 }}>
          <b>Review the scanned details, then Save.</b> Check the supplier, numbers and every line.
          {invoiceFormData.items.some(i => !i.inventoryItemId) && <> Lines marked in amber need you to pick the stock item.</>}
          {invoiceFormData.scannedSupplier && <> The invoice says supplier <b>{invoiceFormData.scannedSupplier}</b>; pick it from the list (or add it under Suppliers).</>}
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>Supplier</label>
          <FocusSelect value={invoiceFormData.supplierId} onChange={e => update('supplierId', e.target.value)}>
            <option value="">Select supplier</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Invoice Number</label>
          <FocusInput value={invoiceFormData.invoiceNumber} onChange={e => update('invoiceNumber', e.target.value)} placeholder="INV-001" />
        </div>
        {isKenya && (
          <div style={fieldWrap}>
            <label style={labelStyle}>KRA Invoice No.</label>
            <FocusInput value={invoiceFormData.kraInvoiceNumber || ''} maxLength={45} onChange={e => update('kraInvoiceNumber', e.target.value.slice(0, 45))} placeholder="KRA / eTIMS invoice number" />
            <div style={{ fontSize: '11.5px', color: invoiceFormData.scanned && invoiceFormData.kraInvoiceNumber ? '#b45309' : '#64748b', marginTop: '4px' }}>
              {(invoiceFormData.kraInvoiceNumber || '').length}/45{invoiceFormData.scanned && invoiceFormData.kraInvoiceNumber ? ' · read by scan, check it against the paper invoice' : ''}
            </div>
          </div>
        )}
        <div style={fieldWrap}>
          <label style={labelStyle}>Invoice Date</label>
          <FocusInput type="date" value={invoiceFormData.invoiceDate} onChange={e => update('invoiceDate', e.target.value)} />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Total Amount</label>
          <FocusInput type="number" step="0.01" value={invoiceFormData.totalAmount} onChange={e => update('totalAmount', parseFloat(e.target.value) || 0)} />
        </div>
      </div>

      <div style={{ marginBottom: '16px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
          <label style={{ ...labelStyle, marginBottom: 0 }}>Items</label>
          <button style={secondaryBtn} onClick={addItem}><FaPlus /> Add Item</button>
        </div>
        {invoiceFormData.items.length > 0 && (
          <div style={{ ...rowStyle, fontSize: '11px', fontWeight: 700, color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.4px', marginBottom: '4px' }}>
            <span style={{ flex: 2 }}>Item</span><span style={{ flex: 1.4 }}>Qty received</span><span style={{ flex: 1 }}>Rate</span><span style={{ flex: 1 }}>Amount</span><span style={{ width: '38px' }} />
          </div>
        )}
        {invoiceFormData.items.length > 0 && (
          <div data-testid="invoice-qty-help" style={{ fontSize: '11.5px', color: '#64748b', margin: '0 0 8px' }}>
            {fixedUnits
              ? 'Type how much came in the unit shown next to it (kg, L, pcs or bags) — units are fixed for each item. Rate = price of ONE of that unit.'
              : 'Qty = how much came (e.g. 9.5 kg, 12 L, 24 pcs) — not 1. Rate = price of ONE kg / L / pc. Bought in bags? Pick “bag”, type the bags and the bag price, and how many kg are in 1 bag — the cost per kg is worked out.'}
          </div>
        )}
        {invoiceFormData.items.map((item, index) => {
          const inv = inventoryItems.find(i => i.id === item.inventoryItemId);
          const needsPick = !item.inventoryItemId;
          // Fixed units: the item's own unit (kg / L / pcs, or its bag) — no kg / g choice for staff.
          const fx = fixedUnits && inv ? fixedBillUnit(inv) : null;
          const units = fx ? [] : invoiceBuyUnits(inv?.unit);
          const buyUnit = fx ? fx.unit : (inv ? billLineUnit(item.buyUnit, inv.unit) : (item.buyUnit || ''));
          const linePackSize = fx ? fx.packSize : item.packSize;
          const amt = invoiceLineAmount(item);
          return (
          <div key={index} style={{ marginBottom: '10px' }}>
            <div style={rowStyle}>
              <FocusSelect style={{ ...inputStyle, flex: 2, ...(needsPick && item.scannedName ? { borderColor: '#f59e0b', background: '#fffbeb' } : {}) }} value={item.inventoryItemId}
                onChange={e => { const picked = inventoryItems.find(i => i.id === e.target.value); patchItem(index, { inventoryItemId: e.target.value, buyUnit: defaultInvoiceBuyUnit(picked?.unit) }); }}>
                <option value="">Select item</option>
                {inventoryItems.map(inv => <option key={inv.id} value={inv.id}>{inv.unit ? `${inv.name} (${inv.unit === 'l' ? 'L' : inv.unit})` : inv.name}</option>)}
              </FocusSelect>
              <div style={{ flex: 1.4, display: 'flex', gap: '4px' }}>
                <FocusInput style={{ ...inputStyle, flex: 1, minWidth: 0 }} type="number" min="0" step="any" placeholder="Qty"
                  value={item.quantity} onChange={e => setQty(index, item, e.target.value)} />
                {units.length > 1 ? (
                  <FocusSelect style={{ ...inputStyle, width: '62px', padding: '8px 4px' }} value={buyUnit} data-testid="invoice-line-unit"
                    onChange={e => { const u = e.target.value; patchItem(index, { buyUnit: u, ...(isPackLine(u, inv?.unit) && !(parseFloat(item.packSize) > 0) ? { packSize: itemPackSize(inv, u) } : {}) }); }}>
                    {units.map(u => <option key={u} value={u}>{u === 'l' ? 'L' : u}</option>)}
                  </FocusSelect>
                ) : (buyUnit ? <span data-testid="invoice-line-unit-fixed" style={{ alignSelf: 'center', fontSize: '12px', color: '#64748b', fontWeight: fx ? 700 : 400 }}>{buyUnit === 'l' ? 'L' : buyUnit}</span>
                  : <span data-testid="invoice-line-unit-none" title="Pick the item — its unit (kg, L, pcs…) shows here" style={{ alignSelf: 'center', fontSize: '12px', color: '#cbd5e1' }}>unit</span>)}
              </div>
              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" step="0.01" placeholder={buyUnit ? `per ${buyUnit === 'l' ? 'L' : buyUnit}` : 'Rate'}
                value={item.unitPrice} onChange={e => setRate(index, item, e.target.value)} />
              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" step="0.01" placeholder="Amount"
                value={item.amount !== undefined ? item.amount : (amt ? Math.round(amt * 100) / 100 : '')} onChange={e => setAmount(index, item, e.target.value)} />
              <button style={dangerBtn} onClick={() => removeItem(index)}><FaTrash /></button>
            </div>
            {inv && (() => {
              // Bought in bags / boxes: how much is in one, then what goes to stock and the cost per kg / L / pc.
              const pack = isPackLine(buyUnit, inv.unit);
              const base = packBaseUnit(inv.unit);
              const baseLabel = base === 'l' ? 'L' : base;
              const q = parseFloat(item.quantity) || 0;
              const stockQty = billLineStockQty(q, buyUnit, inv.unit, linePackSize);
              const showStock = q > 0 && stockQty != null && buyUnit && inv.unit && buyUnit.toLowerCase() !== String(inv.unit).toLowerCase();
              const costPer = stockQty > 0 && amt > 0 ? amt / convertUnits(stockQty, inv.unit, base) : 0;
              if (!pack && !showStock && !(costPer > 0)) return null;
              const f = (n) => n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 4 : 2 });
              return (
                <div data-testid="invoice-line-cost" style={{ fontSize: '11.5px', marginTop: '3px', color: '#64748b', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                  {pack && fx && (
                    <span data-testid="invoice-pack-fixed" style={{ color: '#0f172a', fontWeight: 600 }}>1 {buyUnit} = {linePackSize} {baseLabel}</span>
                  )}
                  {pack && !fx && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#0f172a', fontWeight: 600 }}>
                      1 {buyUnit} =
                      <FocusInput data-testid="invoice-pack-size" type="number" min="0" step="any" placeholder=""
                        style={{ ...inputStyle, width: '70px', padding: '4px 6px', fontSize: '12px' }}
                        value={item.packSize ?? ''} onChange={e => patchItem(index, { packSize: e.target.value })} />
                      {baseLabel}
                    </span>
                  )}
                  {pack && stockQty == null && <span style={{ color: '#b45309', fontWeight: 600 }}>how many {baseLabel} in 1 {buyUnit}?</span>}
                  {showStock && <span>Adds {f(Math.round(stockQty * 1000) / 1000)} {inv.unit} to stock</span>}
                  {costPer > 0 && <span style={{ color: '#047857', fontWeight: 700 }}>= {f(costPer)} per {baseLabel}</span>}
                </div>
              );
            })()}
            {(() => {
              // An item with no cost yet: quantity 1 with a big amount is usually the whole bill typed as 1.
              const q = parseFloat(item.quantity) || 0, old = Number(inv?.costPerUnit) || 0;
              if (!inv || old > 0 || q !== 1 || !(amt >= 300) || !buyUnit || isPackLine(buyUnit, inv.unit) || ['pcs', 'pc', 'piece', 'nos'].includes(String(buyUnit).toLowerCase())) return null;
              const u = buyUnit === 'l' ? 'L' : buyUnit;
              return (
                <div data-testid="invoice-qty-one" style={{ fontSize: '11.5px', marginTop: '3px', color: '#b45309', fontWeight: 600 }}>
                  1 {u} for {amt.toLocaleString(undefined, { maximumFractionDigits: 2 })}? If more came, type how many {u} — the cost per {u} becomes Amount ÷ Qty.
                </div>
              );
            })()}
            {(() => {
              // The whole bill typed as quantity 1 → a price per unit far above what this item costs.
              const q = parseFloat(item.quantity) || 0, old = Number(inv?.costPerUnit) || 0;
              if (!inv || !(q > 0) || !(amt > 0) || !(old > 0)) return null;
              const stockQty = billLineStockQty(q, buyUnit, inv.unit, linePackSize) || 0;
              const per = stockQty > 0 ? amt / stockQty : 0;
              if (!(per > old * 5)) return null;
              const f = (n) => n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 4 : 2 });
              return (
                <div data-testid="invoice-price-jump" style={{ fontSize: '11.5px', marginTop: '3px', color: '#b91c1c', fontWeight: 600 }}>
                  That is {f(per)} per {inv.unit} — {inv.name} costs {f(old)} per {inv.unit} now. Check the quantity.
                </div>
              );
            })()}
            {item.scannedName && (
              <div style={{ fontSize: '11.5px', marginTop: '3px', color: needsPick ? '#b45309' : '#64748b' }}>
                On the invoice: “{item.scannedName}”{needsPick ? ' (pick the matching stock item, or ' : ''}
                {needsPick && createStockFromScan && (
                  <button type="button" onClick={() => createStockFromScan(index)} disabled={creatingStockLine === index}
                    style={{ border: 'none', background: 'none', padding: 0, color: '#047857', fontWeight: 700, fontSize: '11.5px', cursor: 'pointer', textDecoration: 'underline' }}>
                    {creatingStockLine === index ? 'adding…' : 'add it as a new stock item'}
                  </button>
                )}{needsPick ? ')' : ''}
              </div>
            )}
          </div>
          );
        })}
        {invoiceFormData.items.length === 0 && (
          <p style={{ textAlign: 'center', color: '#9ca3af', padding: '20px', fontSize: '14px' }}>No items added yet. Use OCR or add manually.</p>
        )}
        {invoiceFormData.items.length > 0 && (
          <div data-testid="invoice-lines-check" style={{ marginTop: '6px', padding: '10px 12px', borderRadius: '10px', fontSize: '13px',
            background: linesOver ? '#fef2f2' : linesShort ? '#fffbeb' : '#f8fafc', border: `1px solid ${linesOver ? '#fecaca' : linesShort ? '#fde68a' : '#e2e8f0'}`,
            color: linesOver ? '#991b1b' : linesShort ? '#92400e' : '#334155' }}>
            Items add up to <b>{money(linesTotal)}</b>{billTotal > 0 && <> · bill total <b>{money(billTotal)}</b></>}
            {linesOver && (
              <div style={{ marginTop: '4px' }}>
                The items come to more than the bill. <b>Rate</b> is the price of <b>one</b> kg / litre / piece — or type the line&apos;s <b>Amount</b> and the rate is worked out.
                {invoiceFormData.items.length === 1 && (
                  <button type="button" onClick={() => setAmount(0, invoiceFormData.items[0], String(billTotal))}
                    style={{ display: 'block', marginTop: '6px', border: '1px solid #fca5a5', background: 'white', color: '#991b1b', borderRadius: '8px', padding: '5px 10px', fontSize: '12.5px', fontWeight: 600, cursor: 'pointer' }}>
                    Use the bill total ({money(billTotal)}) as this item&apos;s amount
                  </button>
                )}
              </div>
            )}
            {linesShort && !linesOver && <div style={{ marginTop: '4px' }}>The items are well below the bill — a line may be missing (tax is fine).</div>}
          </div>
        )}
      </div>

      <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', marginBottom: '16px', padding: '12px 14px', borderRadius: '10px', background: '#f0fdf4', border: '1px solid #bbf7d0', cursor: 'pointer' }}>
        <input type="checkbox" checked={invoiceFormData.addToStock !== false} onChange={e => update('addToStock', e.target.checked)} style={{ marginTop: '3px', width: '16px', height: '16px', accentColor: '#16a34a' }} />
        <span style={{ fontSize: '13.5px', color: '#14532d', lineHeight: 1.45 }}>
          <b>Add these items to stock</b><br />
          <span style={{ color: '#166534' }}>Untick if you already received these goods through a purchase order or goods receipt.</span>
        </span>
      </label>

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={invoiceFormData.notes} onChange={e => update('notes', e.target.value)} placeholder="Notes" />
      </div>
    </ModalShell>
  );
}

// Shared line editor for returns / transfers: pick an item, enter a quantity (decimals ok), see stock.
function StockLines({ items, setItems, inventoryItems, emptyText, withValue = false, formatCurrency }) {
  const byId = (id) => inventoryItems.find(inv => inv.id === id);
  const update = (index, patch) => { const next = [...items]; next[index] = { ...next[index], ...patch }; setItems(next); };
  return (
    <div style={{ marginBottom: '16px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
        <label style={{ ...labelStyle, marginBottom: 0 }}>Items</label>
        <button style={secondaryBtn} onClick={() => setItems([...items, { inventoryItemId: '', quantity: '' }])}><FaPlus /> Add Item</button>
      </div>
      {items.map((item, index) => {
        const inv = byId(item.inventoryItemId);
        const qty = parseFloat(item.quantity) || 0;
        const over = inv && qty > (Number(inv.currentStock) || 0) + 1e-9;
        return (
          <div key={index} style={{ marginBottom: '10px' }}>
            <div style={rowStyle}>
              <FocusSelect style={{ ...inputStyle, flex: 2 }} value={item.inventoryItemId}
                onChange={e => update(index, { inventoryItemId: e.target.value })}>
                <option value="">Select item</option>
                {inventoryItems.map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
              </FocusSelect>
              <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" placeholder={inv?.unit ? `Qty (${inv.unit})` : 'Qty'}
                value={item.quantity} onChange={e => update(index, { quantity: e.target.value })} />
              {withValue && (
                <FocusInput style={{ ...inputStyle, flex: 1 }} type="number" placeholder={inv?.unit ? `Price per ${inv.unit}` : 'Price'}
                  value={item.costPerUnit ?? ''} onChange={e => update(index, { costPerUnit: e.target.value })} />
              )}
              <button style={dangerBtn} onClick={() => setItems(items.filter((_, i) => i !== index))}><FaTrash /></button>
            </div>
            {inv && (
              <div style={{ fontSize: '11.5px', marginTop: '3px', color: over ? '#b91c1c' : '#64748b' }}>
                In stock: {fmtQty(inv.currentStock)} {inv.unit || ''}{inv.location ? ` · at ${inv.location}` : ''}{over ? ' — more than you have' : ''}
                {withValue && qty > 0 && (() => {
                  // Value of what goes back: the price typed here, else the item's cost now.
                  const per = parseFloat(item.costPerUnit) > 0 ? parseFloat(item.costPerUnit) : (Number(inv.costPerUnit) || 0);
                  const m = (n) => (formatCurrency ? formatCurrency(n) : n.toLocaleString(undefined, { maximumFractionDigits: 2 }));
                  return <span data-testid="return-line-value"> · value {m(Math.round(qty * per * 100) / 100)} ({m(per)} per {inv.unit || 'unit'})</span>;
                })()}
              </div>
            )}
          </div>
        );
      })}
      {items.length === 0 && (
        <p style={{ textAlign: 'center', color: '#9ca3af', padding: '16px', fontSize: '13px' }}>{emptyText}</p>
      )}
    </div>
  );
}

function ModalFooter({ error, saving, onCancel, onSave, label }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
      {error && <span style={{ flex: '1 1 200px', fontSize: '12.5px', color: '#b91c1c' }}>{error}</span>}
      <button style={secondaryBtn} onClick={onCancel} disabled={saving}>Cancel</button>
      <button style={{ ...primaryBtn, opacity: saving ? 0.6 : 1 }} disabled={saving} onClick={onSave}>
        <FaSave /> {saving ? 'Saving…' : label}
      </button>
    </div>
  );
}

// ─── Add Supplier Return Modal ───────────────────────────────────────────────
function AddReturnModal(props) {
  const {
    showAddReturnModal, setShowAddReturnModal,
    returnFormData, setReturnFormData,
    suppliers, purchaseOrders, inventoryItems,
    handleCreateReturn, savingReturn, error, setError,
    getModalStyles, getModalContentStyles, formatCurrency
  } = props;

  const update = (field, value) => setReturnFormData({ ...returnFormData, [field]: value });
  const close = () => { if (!savingReturn) { setShowAddReturnModal(false); if (setError) setError(null); } };

  // Picking a PO fills the supplier and its items (qty left blank — enter only what goes back).
  const pickPO = (poId) => {
    const po = purchaseOrders.find(p => p.id === poId);
    setReturnFormData({
      ...returnFormData,
      purchaseOrderId: poId,
      supplierId: po?.supplierId || returnFormData.supplierId,
      items: po && returnFormData.items.length === 0
        ? (po.items || []).filter(i => i.inventoryItemId).map(i => ({ inventoryItemId: i.inventoryItemId, quantity: '' }))
        : returnFormData.items,
    });
  };
  const supplierPOs = purchaseOrders.filter(po => po.status !== 'cancelled' && (!returnFormData.supplierId || po.supplierId === returnFormData.supplierId));

  return (
    <ModalShell show={showAddReturnModal} onClose={close} title="Return Goods to Supplier"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={<ModalFooter error={error} saving={savingReturn} onCancel={close} onSave={() => handleCreateReturn && handleCreateReturn()} label="Create Return" />}>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px', fontSize: '12.5px', color: '#475569', marginBottom: '14px', lineHeight: 1.5 }}>
        Stock is not changed yet. When the goods actually leave, press <b>Mark sent</b> on the return — that takes them out of stock.
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0 16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>Supplier *</label>
          <FocusSelect value={returnFormData.supplierId} onChange={e => update('supplierId', e.target.value)}>
            <option value="">Select supplier</option>
            {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Purchase Order (optional)</label>
          <FocusSelect value={returnFormData.purchaseOrderId} onChange={e => pickPO(e.target.value)}>
            <option value="">None</option>
            {supplierPOs.map(po => (
              <option key={po.id} value={po.id}>{po.orderNumber || `PO #${po.id?.slice(-6)}`}{po.supplierName ? ` - ${po.supplierName}` : ''}</option>
            ))}
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Why</label>
          <FocusSelect value={returnFormData.returnType} onChange={e => update('returnType', e.target.value)}>
            <option value="damaged">Damaged</option>
            <option value="expired">Expired</option>
            <option value="wrong_item">Wrong item</option>
            <option value="quality">Quality issue</option>
            <option value="excess">Excess / not needed</option>
          </FocusSelect>
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>Details</label>
          <FocusInput value={returnFormData.reason} onChange={e => update('reason', e.target.value)} placeholder="e.g. 3 packets torn" />
        </div>
      </div>

      <StockLines items={returnFormData.items} setItems={items => update('items', items)}
        inventoryItems={inventoryItems} emptyText="Add the items going back" withValue formatCurrency={formatCurrency} />

      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={returnFormData.notes} onChange={e => update('notes', e.target.value)} placeholder="Notes" />
      </div>
    </ModalShell>
  );
}

// ─── Add Stock Transfer Modal ────────────────────────────────────────────────
function AddTransferModal(props) {
  const {
    showAddTransferModal, setShowAddTransferModal,
    transferFormData, setTransferFormData,
    inventoryItems, handleCreateTransfer, savingTransfer, error, setError,
    getModalStyles, getModalContentStyles
  } = props;

  const update = (field, value) => setTransferFormData({ ...transferFormData, [field]: value });
  const close = () => { if (!savingTransfer) { setShowAddTransferModal(false); if (setError) setError(null); } };
  const knownLocations = [...new Set(inventoryItems.map(i => (i.location || '').trim()).filter(Boolean))].sort();

  return (
    <ModalShell show={showAddTransferModal} onClose={close} title="Move Stock Between Areas"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}
      footer={<ModalFooter error={error} saving={savingTransfer} onCancel={close} onSave={() => handleCreateTransfer && handleCreateTransfer()} label="Create Transfer" />}>
      <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '10px 12px', fontSize: '12.5px', color: '#475569', marginBottom: '14px', lineHeight: 1.5 }}>
        For moves inside this outlet (Store → Kitchen, Store → Bar). Total stock stays the same; the move is logged in each item&apos;s history.
        To send stock to another outlet, use Indents / Warehouse instead.
      </div>
      <datalist id="inv-locations">{knownLocations.map(l => <option key={l} value={l} />)}</datalist>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 16px' }}>
        <div style={fieldWrap}>
          <label style={labelStyle}>From *</label>
          <FocusInput list="inv-locations" value={transferFormData.fromLocation} onChange={e => update('fromLocation', e.target.value)} placeholder="e.g. Main Store" />
        </div>
        <div style={fieldWrap}>
          <label style={labelStyle}>To *</label>
          <FocusInput list="inv-locations" value={transferFormData.toLocation} onChange={e => update('toLocation', e.target.value)} placeholder="e.g. Bar" />
        </div>
      </div>

      <StockLines items={transferFormData.items} setItems={items => update('items', items)}
        inventoryItems={inventoryItems} emptyText="Add the items being moved" />

      <div style={fieldWrap}>
        <label style={labelStyle}>Reason</label>
        <FocusInput value={transferFormData.reason} onChange={e => update('reason', e.target.value)} placeholder="e.g. Bar restock for the weekend" />
      </div>
      <div style={fieldWrap}>
        <label style={labelStyle}>Notes</label>
        <FocusTextarea value={transferFormData.notes} onChange={e => update('notes', e.target.value)} placeholder="Notes" />
      </div>
    </ModalShell>
  );
}

// ─── Quick Order Logger Modal ─────────────────────────────────────────────────
function QuickOrderModal(props) {
  const {
    showQuickOrderModal, setShowQuickOrderModal,
    quickOrderMode, setQuickOrderMode,
    quickOrderText, setQuickOrderText,
    quickOrderParsedItems, setQuickOrderParsedItems,
    quickOrderSource, setQuickOrderSource,
    quickOrderParsing, quickOrderConfirming,
    quickOrderManualItems, setQuickOrderManualItems,
    quickOrderResult, setQuickOrderResult,
    menuItems,
    handleParseQuickOrderText, handleParseQuickOrderImage, handleConfirmQuickOrder,
    getModalStyles, getModalContentStyles, isMobile, formatCurrency, error,
  } = props;

  const [menuSearch, setMenuSearch] = useState('');
  const [imageFile, setImageFile] = useState(null);

  const modes = [
    { id: 'manual', label: 'Manual', icon: FaKeyboard },
    { id: 'text', label: 'Paste Text', icon: FaPaste },
    { id: 'image', label: 'Upload Photo', icon: FaImage },
  ];

  const handleCloseQuickOrder = () => {
    setShowQuickOrderModal(false);
    setQuickOrderResult(null);
    setQuickOrderText('');
    setQuickOrderParsedItems([]);
    setQuickOrderManualItems([]);
    setQuickOrderMode('manual');
  };

  const sources = ['zomato', 'swiggy', 'whatsapp', 'phone', 'walk-in', 'other'];

  const filteredMenuItems = (menuItems || []).filter(item =>
    item.name?.toLowerCase().includes(menuSearch.toLowerCase())
  );

  const addManualItem = (item) => {
    const existing = quickOrderManualItems.find(i => i.menuItemId === item.id || i.menuItemId === item._id);
    if (existing) {
      setQuickOrderManualItems(quickOrderManualItems.map(i =>
        (i.menuItemId === item.id || i.menuItemId === item._id) ? { ...i, quantity: i.quantity + 1 } : i
      ));
    } else {
      setQuickOrderManualItems([...quickOrderManualItems, {
        menuItemId: item.id || item._id,
        name: item.name,
        price: item.price || 0,
        quantity: 1,
      }]);
    }
  };

  const updateManualQty = (menuItemId, delta) => {
    setQuickOrderManualItems(quickOrderManualItems.map(i => {
      if (i.menuItemId === menuItemId) {
        const newQty = Math.max(0, i.quantity + delta);
        return { ...i, quantity: newQty };
      }
      return i;
    }).filter(i => i.quantity > 0));
  };

  const removeManualItem = (menuItemId) => {
    setQuickOrderManualItems(quickOrderManualItems.filter(i => i.menuItemId !== menuItemId));
  };

  const updateParsedQty = (index, value) => {
    const updated = [...quickOrderParsedItems];
    updated[index] = { ...updated[index], quantity: Math.max(0, value) };
    setQuickOrderParsedItems(updated);
  };

  const removeParsedItem = (index) => {
    setQuickOrderParsedItems(quickOrderParsedItems.filter((_, i) => i !== index));
  };

  const validItemCount = quickOrderMode === 'manual'
    ? quickOrderManualItems.filter(i => i.quantity > 0).length
    : quickOrderParsedItems.filter(i => i.menuItemId && i.quantity > 0).length;

  const pillStyle = (active) => ({
    padding: '10px 18px', borderRadius: '12px', border: active ? 'none' : '1px solid #e5e7eb',
    background: active ? 'linear-gradient(135deg, #059669, #10b981)' : '#fff',
    color: active ? 'white' : '#6b7280',
    fontWeight: 600, fontSize: '13px', cursor: 'pointer',
    transition: 'all 0.2s', display: 'inline-flex', alignItems: 'center', gap: '8px',
    boxShadow: active ? '0 2px 8px rgba(5,150,105,0.3)' : '0 1px 3px rgba(0,0,0,0.04)',
    flex: 1, justifyContent: 'center',
  });

  const sourceChipStyle = (active) => ({
    padding: '6px 14px', borderRadius: '16px', border: 'none',
    backgroundColor: active ? '#059669' : '#f3f4f6',
    color: active ? 'white' : '#6b7280',
    fontWeight: 600, fontSize: '12px', cursor: 'pointer',
    textTransform: 'capitalize', transition: 'all 0.2s',
  });

  return (
    <ModalShell show={showQuickOrderModal} onClose={handleCloseQuickOrder} title="Log External Order"
      getModalStyles={getModalStyles} getModalContentStyles={getModalContentStyles}>
      {error && !quickOrderResult && (
        <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', fontSize: 13, fontWeight: 600 }}>{error}</div>
      )}

      {/* Deduction Results Screen */}
      {quickOrderResult ? (
        <div>
          {/* Success Header */}
          <div style={{
            textAlign: 'center', padding: '20px 16px', marginBottom: '20px',
            background: 'linear-gradient(135deg, #ecfdf5, #d1fae5)', borderRadius: '14px',
            border: '1px solid #a7f3d0',
          }}>
            <div style={{
              width: '48px', height: '48px', borderRadius: '50%',
              background: 'linear-gradient(135deg, #059669, #10b981)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              margin: '0 auto 12px',
            }}>
              <FaCheckCircle size={22} color="white" />
            </div>
            <h3 style={{ margin: '0 0 4px', fontSize: '18px', fontWeight: 700, color: '#065f46' }}>
              Order Logged Successfully!
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: '#047857' }}>
              {quickOrderResult.items.length} item{quickOrderResult.items.length !== 1 ? 's' : ''} processed
              {quickOrderResult.totalAmount > 0 && ` • Total: ${formatCurrency(quickOrderResult.totalAmount)}`}
            </p>
          </div>

          {/* Items Ordered */}
          <div style={{ marginBottom: '16px' }}>
            <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
              <FaReceipt size={11} /> Items Ordered
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
              {quickOrderResult.items.map((item, i) => (
                <span key={i} style={{
                  display: 'inline-flex', alignItems: 'center', gap: '6px',
                  padding: '6px 12px', backgroundColor: '#f0fdf4', borderRadius: '8px',
                  fontSize: '13px', fontWeight: 600, color: '#065f46', border: '1px solid #bbf7d0',
                }}>
                  {item.name} <span style={{ color: '#059669', fontWeight: 700 }}>×{item.quantity}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Inventory Deductions */}
          {quickOrderResult.deductions.length > 0 ? (
            <div style={{ marginBottom: '16px' }}>
              <label style={{ ...labelStyle, display: 'flex', alignItems: 'center', gap: '6px' }}>
                <FaArrowDown size={11} /> Inventory Deducted
              </label>
              <div style={{
                border: '1px solid #e5e7eb', borderRadius: '12px', overflow: 'hidden',
              }}>
                {/* Table Header */}
                <div style={{
                  display: 'grid', gridTemplateColumns: '1fr 100px 100px',
                  padding: '10px 14px', backgroundColor: '#f9fafb',
                  fontSize: '11px', fontWeight: 700, color: '#9ca3af',
                  textTransform: 'uppercase', letterSpacing: '0.05em',
                  borderBottom: '1px solid #e5e7eb',
                }}>
                  <span>Ingredient</span>
                  <span style={{ textAlign: 'right' }}>Deducted</span>
                  <span style={{ textAlign: 'right' }}>Stock Now</span>
                </div>
                {quickOrderResult.deductions.map((d, i) => {
                  const isLow = d.newStock <= 0;
                  const isWarning = d.newStock > 0 && d.newStock <= 5;
                  return (
                    <div key={i} style={{
                      display: 'grid', gridTemplateColumns: '1fr 100px 100px',
                      padding: '10px 14px', alignItems: 'center',
                      borderBottom: i < quickOrderResult.deductions.length - 1 ? '1px solid #f3f4f6' : 'none',
                      backgroundColor: isLow ? '#fef2f2' : isWarning ? '#fffbeb' : '#fff',
                      animation: `slideInUp 0.3s ease-out ${i * 0.05}s both`,
                    }}>
                      <div>
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#111827' }}>
                          {d.inventoryItemName}
                        </span>
                      </div>
                      <span style={{
                        textAlign: 'right', fontSize: '13px', fontWeight: 600, color: '#ef4444',
                      }}>
                        -{parseFloat(d.quantityDeducted.toFixed(2))} {d.unit}
                      </span>
                      <span style={{
                        textAlign: 'right', fontSize: '13px', fontWeight: 700,
                        color: isLow ? '#dc2626' : isWarning ? '#d97706' : '#059669',
                      }}>
                        {parseFloat(d.newStock.toFixed(2))} {d.unit}
                        {isLow && ' ⚠️'}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div style={{
              padding: '16px', backgroundColor: '#fffbeb', borderRadius: '10px',
              border: '1px solid #fde68a', marginBottom: '16px',
              fontSize: '13px', color: '#92400e', display: 'flex', alignItems: 'center', gap: '8px',
            }}>
              <FaExclamationTriangle size={14} />
              No inventory deductions were made. Check if recipes are linked to menu items.
            </div>
          )}

          {/* Close Button */}
          <div style={{ ...footerStyle, justifyContent: 'center' }}>
            <button style={{ ...primaryBtn, padding: '12px 32px' }} onClick={handleCloseQuickOrder}>
              Done
            </button>
          </div>
        </div>
      ) : (
      <>
      {/* Mode Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '20px' }}>
        {modes.map(m => {
          const Icon = m.icon;
          return (
            <button key={m.id} style={pillStyle(quickOrderMode === m.id)}
              onClick={() => setQuickOrderMode(m.id)}>
              <Icon size={14} />
              {m.label}
            </button>
          );
        })}
      </div>

      {/* Manual Mode */}
      {quickOrderMode === 'manual' && (
        <div>
          <div style={{ marginBottom: '12px' }}>
            <label style={labelStyle}>Search Menu Items</label>
            <FocusInput value={menuSearch} onChange={e => setMenuSearch(e.target.value)}
              placeholder="Type to search menu items..." />
          </div>
          {menuSearch.trim() && (
            <div style={{ maxHeight: '200px', overflowY: 'auto', marginBottom: '12px', border: '1px solid #e5e7eb', borderRadius: '10px' }}>
              {filteredMenuItems.length === 0 && (
                <p style={{ textAlign: 'center', color: '#9ca3af', padding: '16px', fontSize: '13px' }}>No items found</p>
              )}
              {filteredMenuItems.map(item => (
                <div key={item.id || item._id} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '10px 12px', borderBottom: '1px solid #f3f4f6',
                }}>
                  <div>
                    <span style={{ fontWeight: 600, fontSize: '13px', color: '#111827' }}>{item.name}</span>
                    {item.price > 0 && (
                      <span style={{ fontSize: '12px', color: '#6b7280', marginLeft: '8px' }}>
                        {item.price}
                      </span>
                    )}
                  </div>
                  <button style={{ ...secondaryBtn, padding: '6px 12px', fontSize: '12px' }}
                    onClick={() => addManualItem(item)}>
                    <FaPlus size={10} /> Add
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Added items */}
          {quickOrderManualItems.length > 0 && (
            <div style={{ marginBottom: '12px' }}>
              <label style={labelStyle}>Added Items ({quickOrderManualItems.length})</label>
              {quickOrderManualItems.map(item => (
                <div key={item.menuItemId} style={rowStyle}>
                  <span style={{ flex: 1, fontWeight: 600, fontSize: '13px', color: '#111827' }}>{item.name}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button onClick={() => updateManualQty(item.menuItemId, -1)} style={{
                      width: '28px', height: '28px', borderRadius: '8px', border: 'none',
                      backgroundColor: '#fee2e2', color: '#ef4444', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}><FaMinus size={10} /></button>
                    <span style={{ fontWeight: 700, fontSize: '14px', minWidth: '24px', textAlign: 'center' }}>
                      {item.quantity}
                    </span>
                    <button onClick={() => updateManualQty(item.menuItemId, 1)} style={{
                      width: '28px', height: '28px', borderRadius: '8px', border: 'none',
                      backgroundColor: '#d1fae5', color: '#059669', cursor: 'pointer',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}><FaPlus size={10} /></button>
                    <button style={dangerBtn} onClick={() => removeManualItem(item.menuItemId)}>
                      <FaTrash size={10} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          {quickOrderManualItems.length === 0 && (
            <p style={{ textAlign: 'center', color: '#9ca3af', padding: '20px', fontSize: '13px' }}>
              Search and add menu items above
            </p>
          )}
        </div>
      )}

      {/* Text Mode */}
      {quickOrderMode === 'text' && (
        <div>
          <div style={{ marginBottom: '12px' }}>
            <label style={labelStyle}>Paste Order Text</label>
            <FocusTextarea
              style={{ ...inputStyle, minHeight: '120px', resize: 'vertical' }}
              value={quickOrderText}
              onChange={e => setQuickOrderText(e.target.value)}
              placeholder="Paste orders here... e.g. '10 cardamom tea, 5 black coffee' or paste a WhatsApp/Zomato order"
            />
          </div>
          <button
            style={{ ...primaryBtn, opacity: (!quickOrderText.trim() || quickOrderParsing) ? 0.5 : 1, marginBottom: '16px' }}
            disabled={!quickOrderText.trim() || quickOrderParsing}
            onClick={handleParseQuickOrderText}
          >
            {quickOrderParsing ? (
              <>
                <div style={{
                  width: '14px', height: '14px', border: '2px solid rgba(255,255,255,0.3)',
                  borderTop: '2px solid white', borderRadius: '50%', animation: 'spin 1s linear infinite',
                }} />
                Parsing...
              </>
            ) : (
              <><FaSearch size={12} /> Parse with AI</>
            )}
          </button>
        </div>
      )}

      {/* Image Mode */}
      {quickOrderMode === 'image' && (
        <div>
          <div style={{
            marginBottom: '12px', padding: '24px', border: '2px dashed #d1d5db',
            borderRadius: '12px', textAlign: 'center', backgroundColor: '#f9fafb',
            cursor: 'pointer', transition: 'all 0.2s',
          }}
            onClick={() => document.getElementById('quick-order-image-input')?.click()}
          >
            <FaImage size={28} style={{ color: '#9ca3af', marginBottom: '8px' }} />
            <p style={{ color: '#6b7280', fontSize: '13px', margin: 0 }}>
              {imageFile ? imageFile.name : 'Click to upload a photo of the order'}
            </p>
            <input
              id="quick-order-image-input"
              type="file"
              accept="image/*"
              style={{ display: 'none' }}
              onChange={e => { if (e.target.files[0]) setImageFile(e.target.files[0]); }}
            />
          </div>
          <button
            style={{ ...primaryBtn, opacity: (!imageFile || quickOrderParsing) ? 0.5 : 1, marginBottom: '16px' }}
            disabled={!imageFile || quickOrderParsing}
            onClick={() => { if (imageFile) handleParseQuickOrderImage(imageFile); }}
          >
            {quickOrderParsing ? (
              <>
                <div style={{
                  width: '14px', height: '14px', border: '2px solid rgba(255,255,255,0.3)',
                  borderTop: '2px solid white', borderRadius: '50%', animation: 'spin 1s linear infinite',
                }} />
                Extracting...
              </>
            ) : (
              <><FaImage size={12} /> Extract Items</>
            )}
          </button>
        </div>
      )}

      {/* Parsed Items Review (text & image modes) */}
      {(quickOrderMode === 'text' || quickOrderMode === 'image') && quickOrderParsedItems.length > 0 && (
        <div style={{ marginBottom: '12px' }}>
          <label style={labelStyle}>Parsed Items ({quickOrderParsedItems.length})</label>
          {quickOrderParsedItems.map((item, index) => {
            const isUnmatched = !item.menuItemId;
            const isFuzzy = item.matchType === 'fuzzy';
            return (
              <div key={index} style={{
                ...rowStyle,
                backgroundColor: isUnmatched ? '#fef2f2' : rowStyle.backgroundColor,
                border: isUnmatched ? '1px solid #fecaca' : 'none',
              }}>
                <span style={{ flex: 1, fontWeight: 600, fontSize: '13px', color: isUnmatched ? '#dc2626' : '#111827' }}>
                  {item.name || item.parsedName || 'Unknown'}
                </span>
                <FocusInput
                  style={{ ...inputStyle, width: '60px', textAlign: 'center', padding: '6px' }}
                  type="number" min="0"
                  value={item.quantity}
                  onChange={e => updateParsedQty(index, parseInt(e.target.value) || 0)}
                />
                {item.menuItemId && !isFuzzy && (
                  <FaCheckCircle size={14} style={{ color: '#10b981', flexShrink: 0 }} title="Exact match" />
                )}
                {item.menuItemId && isFuzzy && (
                  <FaExclamationTriangle size={14} style={{ color: '#f59e0b', flexShrink: 0 }} title="Fuzzy match" />
                )}
                {isUnmatched && (
                  <FaTimes size={14} style={{ color: '#ef4444', flexShrink: 0 }} title="Unmatched" />
                )}
                <button style={dangerBtn} onClick={() => removeParsedItem(index)}>
                  <FaTrash size={10} />
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Source Selector */}
      <div style={{ marginBottom: '16px' }}>
        <label style={labelStyle}>Order Source</label>
        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
          {sources.map(s => (
            <button key={s} style={sourceChipStyle(quickOrderSource === s)}
              onClick={() => setQuickOrderSource(s)}>
              {s === 'walk-in' ? 'Walk-in' : s.charAt(0).toUpperCase() + s.slice(1)}
            </button>
          ))}
        </div>
      </div>

      {/* Footer */}
      <div style={footerStyle}>
        <button style={secondaryBtn} onClick={handleCloseQuickOrder}>Cancel</button>
        <button
          style={{ ...primaryBtn, opacity: (validItemCount === 0 || quickOrderConfirming) ? 0.5 : 1 }}
          disabled={validItemCount === 0 || quickOrderConfirming}
          onClick={handleConfirmQuickOrder}
        >
          {quickOrderConfirming ? (
            <>
              <div style={{
                width: '14px', height: '14px', border: '2px solid rgba(255,255,255,0.3)',
                borderTop: '2px solid white', borderRadius: '50%', animation: 'spin 1s linear infinite',
              }} />
              Confirming...
            </>
          ) : (
            <><FaCheckCircle size={12} /> Confirm & Deduct Inventory</>
          )}
        </button>
      </div>
      </>
      )}
    </ModalShell>
  );
}

// ─── Main Export ─────────────────────────────────────────────────────────────
// ─── Edit Recipe Modal (Portal) ─────────────────────────────────────────────
function EditRecipeModal(props) {
  const {
    showEditRecipeModal, setShowEditRecipeModal, editingRecipe,
    recipeFormData, setRecipeFormData,
    handleUpdateRecipe, addRecipeIngredient, removeRecipeIngredient, updateRecipeIngredient,
    addRecipeInstruction, removeRecipeInstruction, updateRecipeInstruction,
    inventoryItems, isMobile,
    handleGenerateRecipeSteps, generatingSteps,
    handleGenerateFullRecipe, generatingFullRecipe,
    loading, error,
  } = props;

  if (!showEditRecipeModal || !editingRecipe || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        zIndex: 10002, padding: 20, overflowY: 'auto',
      }}
      onClick={e => { if (e.target === e.currentTarget) setShowEditRecipeModal(false); }}
    >
      <div style={{
        backgroundColor: 'white', borderRadius: 14,
        boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
        width: '100%', maxWidth: isMobile ? '500px' : '820px',
        marginTop: 20, marginBottom: 20,
        display: 'flex', flexDirection: 'column', maxHeight: '90vh',
        overflow: 'hidden',
      }}>
        <div style={{
          background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
          padding: '16px 20px', borderRadius: '14px 14px 0 0',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          flexShrink: 0,
        }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'white' }}>
            Edit Recipe — {editingRecipe.name}
          </h2>
          <button onClick={() => setShowEditRecipeModal(false)} style={{
            background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white',
            cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex',
            alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(10px)',
          }}>
            <FaTimes size={14} />
          </button>
        </div>
        <div style={{ padding: 20, overflowY: 'auto', flex: 1 }}>
          <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
          <RecipeFormBody
            recipeFormData={recipeFormData} setRecipeFormData={setRecipeFormData}
            inventoryItems={inventoryItems}
            addRecipeIngredient={addRecipeIngredient} removeRecipeIngredient={removeRecipeIngredient}
            updateRecipeIngredient={updateRecipeIngredient}
            addRecipeInstruction={addRecipeInstruction} removeRecipeInstruction={removeRecipeInstruction}
            updateRecipeInstruction={updateRecipeInstruction}
            handleGenerateRecipeSteps={handleGenerateRecipeSteps} generatingSteps={generatingSteps}
            handleGenerateFullRecipe={handleGenerateFullRecipe} generatingFullRecipe={generatingFullRecipe}
            onQuickAddIngredientStock={props.quickAddIngredientStock}
            recipes={props.recipes || []} editingRecipeId={props.editingRecipe?._id || props.editingRecipe?.id || null}
          />
        </div>
        {error && (
          <div style={{
            margin: '0 20px', padding: '10px 14px', backgroundColor: '#fef2f2',
            border: '1px solid #fecaca', borderRadius: 8, color: '#dc2626',
            fontSize: 13, display: 'flex', alignItems: 'center', gap: 6,
          }}>
            <span style={{ fontSize: 15 }}>⚠</span> {error}
          </div>
        )}
        <div style={{ padding: '14px 20px', borderTop: '1px solid #e5e7eb', backgroundColor: 'white', flexShrink: 0, display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
          <button style={secondaryBtn} onClick={() => setShowEditRecipeModal(false)}>Cancel</button>
          <button style={{ ...primaryBtn, opacity: loading ? 0.6 : 1, pointerEvents: loading ? 'none' : 'auto' }} onClick={handleUpdateRecipe} disabled={loading}>{loading ? 'Updating...' : <><FaSave /> Update Recipe</>}</button>
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── View Recipe Detail Modal (Portal) ──────────────────────────────────────
function ViewRecipeModal(props) {
  const { showViewRecipeModal, setShowViewRecipeModal, viewingRecipe, isMobile, formatCurrency, inventoryItems, recipes = [] } = props;

  if (!showViewRecipeModal || !viewingRecipe || typeof document === 'undefined') return null;

  const ingredients = viewingRecipe.ingredients || [];
  const instructions = viewingRecipe.instructions || [];

  const getIngCost = (ing, visited = new Set()) => {
    if (ing.type === 'recipe' && ing.subRecipeId) {
      if (visited.has(ing.subRecipeId)) return 0;
      visited.add(ing.subRecipeId);
      const sub = recipes.find(r => (r._id || r.id) === ing.subRecipeId);
      if (!sub) return 0;
      const subTotal = (sub.ingredients || []).reduce((s, i) => s + getIngCost(i, new Set(visited)), 0);
      const perServing = sub.servings > 0 ? subTotal / sub.servings : subTotal;
      return perServing * (ing.quantity || 0);
    }
    const item = inventoryItems.find(i => i.id === ing.inventoryItemId || i._id === ing.inventoryItemId);
    if (!item) return 0;
    const convertedQty = convertUnits(ing.quantity || 0, ing.unit, item.unit);
    return convertedQty * (item.costPerUnit || 0);
  };
  const totalCost = ingredients.reduce((s, i) => s + getIngCost(i), 0);
  const costPerServing = viewingRecipe.servings > 0 ? totalCost / viewingRecipe.servings : totalCost;

  return createPortal(
    <div
      style={{
        position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
        zIndex: 10002, padding: 20, overflowY: 'auto',
      }}
      onClick={e => { if (e.target === e.currentTarget) setShowViewRecipeModal(false); }}
    >
      <div style={{
        backgroundColor: 'white', borderRadius: 14,
        boxShadow: '0 20px 40px rgba(0,0,0,0.3)',
        width: '100%', maxWidth: isMobile ? '500px' : '700px',
        marginTop: 20, marginBottom: 20,
      }}>
        {/* Header */}
        <div style={{
          background: 'linear-gradient(135deg, #059669 0%, #10b981 100%)',
          padding: '20px 24px', borderRadius: '14px 14px 0 0',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: 22, fontWeight: 800, color: '#fff' }}>{viewingRecipe.name}</h2>
              {viewingRecipe.category && (
                <span style={{
                  display: 'inline-block', marginTop: 8, padding: '3px 12px',
                  backgroundColor: 'rgba(255,255,255,0.25)', borderRadius: 20,
                  fontSize: 12, fontWeight: 600, color: '#fff', backdropFilter: 'blur(4px)',
                }}>{viewingRecipe.category}</span>
              )}
            </div>
            <button onClick={() => setShowViewRecipeModal(false)} style={{
              background: 'rgba(255,255,255,0.2)', border: 'none', color: 'white',
              cursor: 'pointer', padding: 6, borderRadius: 8, display: 'flex',
              alignItems: 'center', justifyContent: 'center',
            }}>
              <FaTimes size={16} />
            </button>
          </div>
          {/* Stats */}
          <div style={{ display: 'flex', gap: 16, marginTop: 14, flexWrap: 'wrap' }}>
            {viewingRecipe.servings > 0 && (
              <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#34d399' }} />
                {viewingRecipe.servings} serving{viewingRecipe.servings !== 1 ? 's' : ''}
              </span>
            )}
            {viewingRecipe.prepTime > 0 && (
              <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#fbbf24' }} />
                {viewingRecipe.prepTime}m prep
              </span>
            )}
            {viewingRecipe.cookTime > 0 && (
              <span style={{ fontSize: 13, color: 'rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', backgroundColor: '#f87171' }} />
                {viewingRecipe.cookTime}m cook
              </span>
            )}
            <span style={{ fontSize: 13, color: '#fff', fontWeight: 700, marginLeft: 'auto' }}>
              Cost: {formatCurrency(costPerServing)}/serving
            </span>
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: 24 }}>
          {/* Description */}
          {viewingRecipe.description && (
            <div style={{ marginBottom: 20 }}>
              <h4 style={{ margin: '0 0 8px', fontSize: 13, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5 }}>Description</h4>
              <p style={{ margin: 0, fontSize: 14, color: '#374151', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{viewingRecipe.description}</p>
            </div>
          )}

          {/* Ingredients */}
          {ingredients.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <h4 style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Ingredients ({ingredients.length})
              </h4>
              <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: 6 }}>
                {ingredients.map((ing, idx) => {
                  const isSubRecipe = ing.type === 'recipe';
                  return (
                  <div key={idx} style={{
                    display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px',
                    backgroundColor: isSubRecipe ? '#f5f3ff' : '#f9fafb', borderRadius: 8, fontSize: 14,
                    border: isSubRecipe ? '1px solid #e9e5ff' : 'none',
                  }}>
                    {isSubRecipe ? (
                      <FaLink size={10} style={{ color: '#7c3aed', flexShrink: 0 }} />
                    ) : (
                      <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#059669', flexShrink: 0 }} />
                    )}
                    <span style={{ fontWeight: 600, color: isSubRecipe ? '#7c3aed' : '#374151' }}>
                      {fmtQty(ing.quantity)} {isSubRecipe ? 'srv' : ing.unit}
                    </span>
                    <span style={{ color: isSubRecipe ? '#7c3aed' : '#6b7280' }}>
                      {ing.inventoryItemName || 'Unknown'}
                      {isSubRecipe && <span style={{ fontSize: 11, marginLeft: 4, opacity: 0.7 }}>(sub-recipe)</span>}
                    </span>
                  </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Instructions */}
          {instructions.length > 0 && instructions.some(s => s.trim()) && (
            <div style={{ marginBottom: 20 }}>
              <h4 style={{ margin: '0 0 10px', fontSize: 13, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5 }}>Instructions</h4>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {instructions.filter(s => s.trim()).map((step, idx) => (
                  <div key={idx} style={{
                    display: 'flex', gap: 12, padding: '10px 14px',
                    backgroundColor: '#f0fdf4', borderRadius: 8, borderLeft: '3px solid #059669',
                  }}>
                    <span style={{
                      fontWeight: 800, color: '#059669', fontSize: 14, minWidth: 22,
                    }}>{idx + 1}.</span>
                    <span style={{ fontSize: 14, color: '#374151', lineHeight: 1.5 }}>{step}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Notes */}
          {viewingRecipe.notes && (
            <div style={{
              padding: '12px 16px', backgroundColor: '#fffbeb', borderRadius: 8,
              border: '1px solid #fde68a', fontSize: 13, color: '#92400e', lineHeight: 1.5,
            }}>
              <strong>Notes:</strong> {viewingRecipe.notes}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

// ─── Stock History Modal ─────────────────────────────────────────────────────
// "Used in": which menu items consume this stock item (read-only, GET …/used-in).
function UsedInSection({ restaurantId, itemId }) {
  const [state, setState] = useState({ loading: true, data: null, error: null });
  useEffect(() => {
    let alive = true;
    if (!restaurantId || !itemId) return undefined;
    setState({ loading: true, data: null, error: null });
    apiClient.getStockItemUsage(restaurantId, itemId)
      .then(d => { if (alive) setState({ loading: false, data: d, error: null }); })
      .catch(e => { if (alive) setState({ loading: false, data: null, error: e.message || 'Could not load' }); });
    return () => { alive = false; };
  }, [restaurantId, itemId]);
  const used = state.data?.usedIn || [];
  const tagStyle = (st) => ({ fontSize: '10.5px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', whiteSpace: 'nowrap',
    color: st === 'draft' ? '#b45309' : '#047857', background: st === 'draft' ? '#fffbeb' : '#ecfdf5' });
  return (
    <div style={{ marginBottom: '20px', padding: '14px 16px', borderRadius: '12px', background: '#fafafa', border: '1px solid #e5e7eb' }}>
      <label style={{ ...labelStyle, fontSize: '13px', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
        <FaLink size={11} /> Used in {state.data ? `${used.length} menu item${used.length === 1 ? '' : 's'}` : ''}
      </label>
      {state.loading && <div style={{ fontSize: '12.5px', color: '#9ca3af' }}>Loading…</div>}
      {state.error && <div style={{ fontSize: '12.5px', color: '#b91c1c' }}>{state.error}</div>}
      {state.data && used.length === 0 && (
        <div style={{ fontSize: '12.5px', color: '#6b7280' }}>No menu item uses this stock item, so sales don&apos;t change its stock. Link it from Inventory → Recipe mapping or a recipe.</div>
      )}
      {used.length > 0 && (
        <div style={{ display: 'grid', gap: '6px' }}>
          {used.map(u => (
            <div key={u.recipeId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', fontSize: '12.5px', padding: '6px 10px', background: 'white', border: '1px solid #eef0f3', borderRadius: '8px' }}>
              <span style={{ color: '#111827', fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {u.menuItemName || u.recipeName}{u.mode === 'sell_through' ? ' · sell-through' : ''}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0, color: '#4b5563', fontVariantNumeric: 'tabular-nums' }}>
                <span>{fmtQty(u.quantity)} {u.unit} / plate</span>
                <span style={{ color: u.unitProblem ? '#b91c1c' : '#6b7280' }}>{u.unitProblem ? 'unit mismatch' : `${u.platesPossible ?? '–'} possible`}</span>
                <span style={tagStyle(u.status)}>{u.status === 'draft' ? 'Draft (AI)' : 'Mapped'}</span>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// Where a stock movement came from, in words (source codes from the server).
const TX_SOURCE_LABEL = {
  ORDER: 'Sale', ORDER_SHORTFALL: 'Sold more than was in stock — set back to 0', ORDER_RETURNED: 'Sale cancelled / returned',
  SUPPLIER_INVOICE: 'Supplier invoice', RECEIVE: 'Received', PURCHASE: 'Purchase', INDENT_RECEIVED: 'Received from central kitchen',
  MANUAL: 'Edited by hand', UNIT_CHANGE: 'Unit changed', MENU_TRACK: 'Stock set on the menu item', AUDIT: 'Stock count',
  BAR_COUNT: 'Bar count', WASTE: 'Waste', DISH_WASTE: 'Dish waste', EXPIRY: 'Expired', LEFTOVER: 'Leftover',
  PRODUCTION: 'Production', CK_PRODUCTION: 'Central kitchen production', CK_DISTRIBUTION: 'Sent to outlets',
  SUPPLIER_RETURN: 'Returned to supplier', STOCK_TRANSFER: 'Moved', SMART_IMPORT: 'Imported', INITIAL: 'Opening stock',
  KITCHEN_DISPLAY: 'Used on kitchen screen', MANUAL_IN: 'Added by hand (Manual stock)', MANUAL_OUT: 'Used (Manual stock)',
};
const txSourceLabel = (src) => TX_SOURCE_LABEL[src] || (src ? String(src).replace(/_/g, ' ').toLowerCase() : '');

function StockHistoryModal({ showStockHistoryModal, setShowStockHistoryModal, stockHistoryItem, stockHistoryData, getModalStyles, getModalContentStyles, formatCurrency, currentRestaurant }) {
  const transactions = stockHistoryData?.transactions || [];
  const batches = stockHistoryData?.batches || [];
  const unlogged = stockHistoryData?.unlogged || [];
  // Excel / CSV of every movement — date, what, how much, stock before → after, who
  const exportHistory = () => {
    const esc = (v) => { const t = String(v ?? ''); const safe = /^[=+\-@]/.test(t) && !/^[-+]?[\d.,\s]+$/.test(t) ? `'${t}` : t; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };
    const rows = [['Date', 'What', 'Where from', 'Quantity', 'Unit', 'Stock before', 'Stock after', 'Cost per unit', 'By', 'Notes']];
    transactions.forEach(tx => rows.push([
      new Date(tx.date || tx.createdAt).toLocaleString(), tx.type, txSourceLabel(tx.source), tx.quantityChange ?? tx.quantity ?? '',
      tx.unit || stockHistoryItem?.unit || '', tx.previousStock ?? '', tx.newStock ?? '', tx.costPerUnit ?? '',
      tx.performedByName || tx.performedBy || '', tx.notes || tx.reason || '',
    ]));
    unlogged.forEach(u => rows.push([u.before ? new Date(u.before).toLocaleString() : 'now', 'NOT IN HISTORY', 'Changed outside the history', '', stockHistoryItem?.unit || '', u.from, u.to, '', '', '']));
    const blob = new Blob(['\uFEFF' + rows.map(r => r.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `stock-history-${String(stockHistoryItem?.name || 'item').replace(/[^\w-]+/g, '_')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const typeBadge = (type) => {
    const map = {
      ADDITION: { bg: '#dcfce7', color: '#166534', label: 'Addition' },
      DEDUCTION: { bg: '#fef2f2', color: '#991b1b', label: 'Deduction' },
      ADJUSTMENT: { bg: '#dbeafe', color: '#1e40af', label: 'Adjustment' },
      SUPPLIER_RETURN: { bg: '#fef3c7', color: '#92400e', label: 'Returned to supplier' },
      TRANSFER: { bg: '#ede9fe', color: '#5b21b6', label: 'Moved' },
      WASTE: { bg: '#fef2f2', color: '#991b1b', label: 'Waste' },
      MANUAL: { bg: '#f3f4f6', color: '#374151', label: 'Manual' },
    };
    const s = map[type] || map.MANUAL;
    return (
      <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '9999px', fontSize: '11px', fontWeight: 700, backgroundColor: s.bg, color: s.color }}>
        {s.label}
      </span>
    );
  };

  const priceTrendBadge = (current, previous) => {
    if (current == null || !current || previous == null) return null;
    const curr = parseFloat(current);
    const prev = parseFloat(previous);
    if (!prev && !curr) return null;
    if (!prev && curr > 0) return null; // first purchase, no comparison
    const diff = curr - prev;
    const pct = prev > 0 ? ((diff / prev) * 100).toFixed(1) : 0;
    if (Math.abs(diff) < 0.01) {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 6px', borderRadius: '9999px', fontSize: '10px', fontWeight: 700, backgroundColor: '#f0fdf4', color: '#166534' }}>
          = Same price
        </span>
      );
    }
    if (diff > 0) {
      return (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 6px', borderRadius: '9999px', fontSize: '10px', fontWeight: 700, backgroundColor: '#fef2f2', color: '#dc2626' }}>
          ▲ +{pct}% ({formatCurrency(diff)} more)
        </span>
      );
    }
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '1px 6px', borderRadius: '9999px', fontSize: '10px', fontWeight: 700, backgroundColor: '#dcfce7', color: '#166534' }}>
        ▼ {pct}% ({formatCurrency(Math.abs(diff))} less)
      </span>
    );
  };

  const fmtDate = (d) => {
    if (!d) return '—';
    const dt = new Date(d);
    return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) + ' · ' + dt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  };

  const fmtShortDate = (d) => {
    if (!d) return '—';
    return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const batchStatus = (batch) => {
    if (batch.remainingQty <= 0) return { label: 'Depleted', bg: '#f3f4f6', color: '#6b7280' };
    if (batch.expiryDate && new Date(batch.expiryDate) < new Date()) return { label: 'Expired', bg: '#fef2f2', color: '#ef4444' };
    return { label: 'Active', bg: '#dcfce7', color: '#166534' };
  };

  const daysToExpiry = (expiryDate) => {
    if (!expiryDate) return null;
    const diff = Math.ceil((new Date(expiryDate) - new Date()) / (1000 * 60 * 60 * 24));
    return diff;
  };

  // Compute price trend summary from batches (sorted oldest → newest)
  const pricedBatches = [...batches].filter(b => b.costPerUnit > 0).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const priceHistory = pricedBatches.map(b => ({ cost: b.costPerUnit, date: b.createdAt, supplier: b.supplier }));
  const latestPrice = priceHistory.length > 0 ? priceHistory[priceHistory.length - 1].cost : null;
  const previousPrice = priceHistory.length > 1 ? priceHistory[priceHistory.length - 2].cost : null;
  const lowestPrice = priceHistory.length > 0 ? Math.min(...priceHistory.map(p => p.cost)) : null;
  const highestPrice = priceHistory.length > 0 ? Math.max(...priceHistory.map(p => p.cost)) : null;

  return (
    <ModalShell
      show={showStockHistoryModal}
      onClose={() => setShowStockHistoryModal(false)}
      title={<span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}><FaHistory size={14} /> Stock History{stockHistoryItem ? ` — ${stockHistoryItem.name}` : ''}</span>}
      getModalStyles={getModalStyles}
      getModalContentStyles={getModalContentStyles}
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button style={secondaryBtn} onClick={() => setShowStockHistoryModal(false)}>Close</button>
        </div>
      }
    >
      {showStockHistoryModal && stockHistoryItem?.id && (
        <UsedInSection restaurantId={currentRestaurant?.id} itemId={stockHistoryItem.id} />
      )}

      {/* ── Price Trend Summary ── */}
      {priceHistory.length > 0 && (
        <div style={{ marginBottom: '20px', padding: '14px 16px', borderRadius: '12px', background: 'linear-gradient(135deg, #f0f9ff, #eff6ff)', border: '1px solid #bfdbfe' }}>
          <label style={{ ...labelStyle, fontSize: '13px', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
            Price Trend
            {latestPrice && previousPrice && priceTrendBadge(latestPrice, previousPrice)}
          </label>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '10px' }}>
            <div style={{ textAlign: 'center', padding: '8px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
              <div style={{ fontSize: '11px', color: '#6b7280', marginBottom: '2px' }}>Current</div>
              <div style={{ fontSize: '16px', fontWeight: 800, color: '#1f2937' }}>{formatCurrency(latestPrice)}</div>
              <div style={{ fontSize: '10px', color: '#9ca3af' }}>per {stockHistoryItem?.unit || 'unit'}</div>
            </div>
            {previousPrice && (
              <div style={{ textAlign: 'center', padding: '8px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #e5e7eb' }}>
                <div style={{ fontSize: '11px', color: '#6b7280', marginBottom: '2px' }}>Previous</div>
                <div style={{ fontSize: '16px', fontWeight: 800, color: '#6b7280' }}>{formatCurrency(previousPrice)}</div>
                <div style={{ fontSize: '10px', color: '#9ca3af' }}>per {stockHistoryItem?.unit || 'unit'}</div>
              </div>
            )}
            {lowestPrice !== highestPrice && (
              <>
                <div style={{ textAlign: 'center', padding: '8px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #dcfce7' }}>
                  <div style={{ fontSize: '11px', color: '#059669', marginBottom: '2px' }}>Lowest</div>
                  <div style={{ fontSize: '16px', fontWeight: 800, color: '#059669' }}>{formatCurrency(lowestPrice)}</div>
                  <div style={{ fontSize: '10px', color: '#9ca3af' }}>all time</div>
                </div>
                <div style={{ textAlign: 'center', padding: '8px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #fecaca' }}>
                  <div style={{ fontSize: '11px', color: '#dc2626', marginBottom: '2px' }}>Highest</div>
                  <div style={{ fontSize: '16px', fontWeight: 800, color: '#dc2626' }}>{formatCurrency(highestPrice)}</div>
                  <div style={{ fontSize: '10px', color: '#9ca3af' }}>all time</div>
                </div>
              </>
            )}
          </div>
          {/* Mini price timeline */}
          {priceHistory.length > 1 && (
            <div style={{ marginTop: '10px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
              {priceHistory.map((p, i) => {
                const prev = i > 0 ? priceHistory[i - 1].cost : null;
                const trendIcon = prev === null ? '' : p.cost > prev ? '▲' : p.cost < prev ? '▼' : '=';
                const trendColor = prev === null ? '#6b7280' : p.cost > prev ? '#dc2626' : p.cost < prev ? '#059669' : '#6b7280';
                return (
                  <span key={i} style={{ display: 'inline-flex', alignItems: 'center', gap: '2px', fontSize: '11px', padding: '2px 6px', borderRadius: '6px', backgroundColor: '#f9fafb', border: '1px solid #e5e7eb' }}>
                    <span style={{ color: trendColor, fontWeight: 700 }}>{trendIcon}</span>
                    <span style={{ fontWeight: 600 }}>{formatCurrency(p.cost)}</span>
                    <span style={{ color: '#9ca3af', fontSize: '10px' }}>{fmtShortDate(p.date)}</span>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ── Transaction Timeline ── */}
      <div style={{ marginBottom: '24px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', gap: 8 }}>
          <label style={{ ...labelStyle, fontSize: '13px', marginBottom: 0 }}>Transaction Timeline</label>
          {transactions.length > 0 && (
            <button type="button" onClick={exportHistory} data-testid="stock-history-export"
              style={{ border: '1px solid #d1d5db', background: 'white', borderRadius: 8, padding: '5px 10px', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              Download (Excel / CSV)
            </button>
          )}
        </div>
        {unlogged.length > 0 && (
          <div data-testid="stock-history-unlogged" style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 10, padding: '10px 12px', marginBottom: 12, fontSize: 12.5, color: '#92400e' }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>Changed outside this history</div>
            {unlogged.map((u, k) => (
              <div key={k}>
                Stock went {fmtQty(u.from)} → {fmtQty(u.to)} {stockHistoryItem?.unit || ''}
                {u.before ? ` between ${fmtDate(u.after)} and ${fmtDate(u.before)}` : ` after ${fmtDate(u.after)} (now)`} with no record — e.g. an edit from an older app or desktop.
              </div>
            ))}
          </div>
        )}
        {transactions.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px', color: '#9ca3af', fontSize: '13px' }}>No stock movements recorded yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0' }}>
            {transactions.map((tx, i) => {
              const isMove = tx.type === 'TRANSFER';
              const signed = Number(tx.quantityChange);
              // Sign from the row itself where it has one (audit/return rows are negative, not "+").
              const isDeduct = !isMove && (tx.type === 'DEDUCTION' || tx.type === 'WASTE' || (Number.isFinite(signed) && signed < 0));
              const isAdd = !isMove && !isDeduct;
              const qtyColor = isMove ? '#5b21b6' : isDeduct ? '#ef4444' : '#059669';
              const qtyPrefix = isMove ? '⇄ ' : isDeduct ? '−' : '+';
              const qty = fmtQty(isMove ? (tx.transferQuantity ?? tx.quantity) : (tx.quantityChange != null ? Math.abs(tx.quantityChange) : tx.quantity));
              return (
                <div key={tx._id || tx.id || i} style={{
                  padding: '12px 14px', borderLeft: '3px solid #e5e7eb',
                  marginLeft: '8px', position: 'relative',
                  backgroundColor: i === 0 ? '#f0fdf4' : 'transparent',
                  borderRadius: i === 0 ? '0 8px 8px 0' : '0',
                }}>
                  {/* timeline dot */}
                  <div style={{
                    position: 'absolute', left: '-7px', top: '16px',
                    width: '10px', height: '10px', borderRadius: '50%',
                    backgroundColor: isAdd ? '#059669' : isDeduct ? '#ef4444' : '#3b82f6',
                    border: '2px solid white', boxShadow: '0 0 0 2px #e5e7eb',
                  }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '12px', color: '#6b7280' }}>{fmtDate(tx.date || tx.createdAt)}</span>
                    {tx.source === 'UNIT_CHANGE'
                      ? <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '9999px', fontSize: '11px', fontWeight: 700, backgroundColor: '#e0e7ff', color: '#3730a3' }}>Unit changed</span>
                      : typeBadge(tx.type)}
                    {tx.source !== 'UNIT_CHANGE' && (
                      <span style={{ fontWeight: 700, fontSize: '13px', color: qtyColor }}>
                        {qtyPrefix}{qty} {tx.unit || stockHistoryItem?.unit || ''}
                      </span>
                    )}
                  </div>
                  {(tx.previousStock != null && tx.newStock != null) && (
                    <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '2px' }}>
                      Stock: {fmtQty(tx.previousStock)} → {fmtQty(tx.newStock)}
                    </div>
                  )}
                  {/* Price info */}
                  {tx.costPerUnit > 0 && (
                    <div style={{ fontSize: '12px', color: '#374151', marginBottom: '2px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span>@ {formatCurrency(tx.costPerUnit)}/{stockHistoryItem?.unit || 'unit'}</span>
                      {tx.totalCost > 0 && <span style={{ color: '#6b7280' }}>= {formatCurrency(tx.totalCost)} total</span>}
                      {priceTrendBadge(tx.costPerUnit, tx.previousCostPerUnit)}
                    </div>
                  )}
                  {tx.notes && (
                    <div style={{ fontSize: '12px', color: '#374151', marginTop: '2px' }}>{tx.notes}</div>
                  )}
                  {(tx.performedBy || tx.source) && (
                    <div style={{ fontSize: '11px', color: '#9ca3af', marginTop: '2px' }}>
                      {tx.source ? txSourceLabel(tx.source) : ''}{(tx.performedByName || tx.performedBy) && tx.source ? ' · ' : ''}{(tx.performedByName || tx.performedBy) ? `By: ${tx.performedByName || tx.performedBy}` : ''}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Active Batches ── */}
      <div>
        <label style={{ ...labelStyle, fontSize: '13px', marginBottom: '12px' }}>Batches</label>
        {batches.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '24px', color: '#9ca3af', fontSize: '13px' }}>No batch data available.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
              <thead>
                <tr style={{ backgroundColor: '#f9fafb', textAlign: 'left' }}>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Batch #</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Date</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Cost/Unit</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Remaining / Original</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Batch Value</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Status</th>
                  <th style={{ padding: '8px 10px', fontWeight: 700, color: '#6b7280', borderBottom: '1px solid #e5e7eb' }}>Expiry</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((batch, i) => {
                  const status = batchStatus(batch);
                  const dte = daysToExpiry(batch.expiryDate);
                  const dteColor = dte === null ? '#9ca3af' : dte <= 0 ? '#ef4444' : dte <= 3 ? '#f59e0b' : '#374151';
                  const batchValue = (batch.remainingQty || 0) * (batch.costPerUnit || 0);
                  // Find previous batch for price comparison
                  const prevBatch = i < batches.length - 1 ? batches[i + 1] : null; // batches sorted newest first
                  return (
                    <tr key={batch._id || batch.id || i} style={{ borderBottom: '1px solid #f3f4f6' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 600 }}>{batches.length - i}</td>
                      <td style={{ padding: '8px 10px' }}>{fmtShortDate(batch.createdAt)}{batch.batchNumber && <div style={{ fontSize: '11px', color: '#64748b' }}>#{batch.batchNumber}</div>}</td>
                      <td style={{ padding: '8px 10px' }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                          <span style={{ fontWeight: 700 }}>{batch.costPerUnit ? formatCurrency(batch.costPerUnit) : '—'}</span>
                          {prevBatch?.costPerUnit > 0 && batch.costPerUnit > 0 && priceTrendBadge(batch.costPerUnit, prevBatch.costPerUnit)}
                        </div>
                      </td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{ fontWeight: 600 }}>{fmtQty(batch.remainingQty)}</span>
                        <span style={{ color: '#9ca3af' }}> / {batch.quantity || batch.originalQty}</span>
                        <span style={{ color: '#9ca3af', marginLeft: '4px' }}>{batch.unit || stockHistoryItem?.unit || ''}</span>
                      </td>
                      <td style={{ padding: '8px 10px', fontWeight: 600, color: batchValue > 0 ? '#1f2937' : '#9ca3af' }}>
                        {batchValue > 0 ? formatCurrency(batchValue) : '—'}
                      </td>
                      <td style={{ padding: '8px 10px' }}>
                        <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: '9999px', fontSize: '11px', fontWeight: 700, backgroundColor: status.bg, color: status.color }}>
                          {status.label}
                        </span>
                      </td>
                      <td style={{ padding: '8px 10px', fontWeight: 600, color: dteColor }}>
                        {dte === null ? '—' : dte <= 0 ? `Expired ${Math.abs(dte)}d ago` : `${dte}d`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </ModalShell>
  );
}

function DeleteConfirmModal({ deleteConfirmModal, setDeleteConfirmModal, confirmDeleteItem, getModalStyles }) {
  if (!deleteConfirmModal?.show) return null;
  const isLinked = !!deleteConfirmModal.linkedMessage;

  return (
    <div style={getModalStyles()} onClick={() => setDeleteConfirmModal({ show: false, itemId: null, itemName: '', linkedMessage: '' })}>
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          backgroundColor: 'white',
          borderRadius: '16px',
          padding: '32px',
          maxWidth: '440px',
          width: '100%',
          boxShadow: '0 20px 40px rgba(0, 0, 0, 0.3)',
        }}
      >
        <div style={{
          width: '56px', height: '56px', margin: '0 auto 20px',
          backgroundColor: isLinked ? '#fef3c7' : '#fee2e2',
          borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: '24px',
        }}>
          {isLinked ? '🔗' : '🗑️'}
        </div>

        <h3 style={{ fontSize: '18px', fontWeight: 700, color: '#1f2937', textAlign: 'center', marginBottom: '12px' }}>
          {isLinked ? 'Cannot Delete Item' : 'Delete Item?'}
        </h3>

        <p style={{ fontSize: '14px', color: '#6b7280', textAlign: 'center', lineHeight: '1.6', marginBottom: '24px' }}>
          {isLinked
            ? deleteConfirmModal.linkedMessage
            : <>Are you sure you want to delete <strong style={{ color: '#1f2937' }}>{deleteConfirmModal.itemName}</strong>? This action cannot be undone.</>
          }
        </p>

        <div style={{ display: 'flex', gap: '12px', justifyContent: 'center' }}>
          <button
            onClick={() => setDeleteConfirmModal({ show: false, itemId: null, itemName: '', linkedMessage: '' })}
            style={{
              padding: '10px 24px', backgroundColor: '#f3f4f6', color: '#374151',
              border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 600, cursor: 'pointer',
            }}
          >
            {isLinked ? 'OK' : 'Cancel'}
          </button>
          {!isLinked && (
            <button
              onClick={confirmDeleteItem}
              style={{
                padding: '10px 24px', backgroundColor: '#dc2626', color: 'white',
                border: 'none', borderRadius: '8px', fontSize: '14px', fontWeight: 600, cursor: 'pointer',
              }}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export { RecipeFormBody, units as recipeUnits, inputStyle as recipeInputStyle, labelStyle as recipeLabelStyle, fieldWrap as recipeFieldWrap, primaryBtn as recipePrimaryBtn, secondaryBtn as recipeSecondaryBtn };

export default function InventoryModals(props) {
  return (
    <>
      <AddEditItemModal {...props} />
      <AddSupplierModal {...props} />
      <AddPurchaseOrderModal {...props} />
      <AddRecipeModal {...props} />
      <EditRecipeModal {...props} />
      <ViewRecipeModal {...props} />
      <QuickStockModal {...props} />
      <AddGRNModal {...props} />
      <AddRequisitionModal {...props} />
      <AddInvoiceModal {...props} />
      <AddReturnModal {...props} />
      <AddTransferModal {...props} />
      <QuickOrderModal {...props} />
      <StockHistoryModal {...props} />
      <DeleteConfirmModal {...props} />
    </>
  );
}
