'use client';

// Inventory → "Manual stock": a full page (on the inventory page) for restaurants that keep stock by
// hand. Add stock (10 kg aloo), enter what was used (1 kg today, 0.5 kg tomorrow), see the month's
// entries and per-item totals, download the month as Excel. Backend: /api/inventory/:id/manual-entries.
// Nothing automatic changes — recipe / sold-as-is deduction keeps running as before. Dec 2026.
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { FaArrowLeft, FaPlus, FaMinus, FaDownload, FaChevronLeft, FaChevronRight, FaSearch, FaTimes, FaExclamationTriangle } from 'react-icons/fa';
import apiClient from '../../../../lib/api';
import { UNIT_CONVERSIONS } from '../utils/unitConversion';
import { fmtQty } from '../utils/formatQty';
import { exportManualStockExcel } from '../utils/inventoryExport';

const GREEN = '#059669';
const ORANGE = '#ea580c';
const idOf = (i) => i?._id || i?.id;
const monthLabel = (m) => { const [y, mo] = String(m || '').split('-').map(Number); return y ? new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' }) : ''; };
const shiftMonth = (m, d) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + d, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };
const dayLabel = (d) => { const [y, m, dd] = String(d || '').split('-').map(Number); return y ? new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }) : ''; };
const newRequestId = () => { try { return crypto.randomUUID(); } catch { return `${Date.now()}-${Math.random().toString(36).slice(2)}`; } };

// Units the person can type in for an item: same kind as its stock unit (kg ↔ g, L ↔ ml), else its own.
function unitChoices(unit) {
  const u = String(unit || '').toLowerCase().trim();
  const dim = UNIT_CONVERSIONS[u]?.dimension;
  if (dim === 'mass') return [...new Set([u, 'kg', 'g'])];
  if (dim === 'volume') return [...new Set([u, 'l', 'ml'])];
  return [unit || 'pcs'];
}
const toItemUnit = (qty, from, item) => {
  const f = UNIT_CONVERSIONS[String(from || '').toLowerCase().trim()];
  const t = UNIT_CONVERSIONS[String(item?.unit || '').toLowerCase().trim()];
  if (!f || !t || f.dimension !== t.dimension) return qty;
  return (qty * f.toBase) / t.toBase;
};

export default function ManualStockView({ restaurantId, restaurantName, inventoryItems = [], recipes = [], isMobile, canEdit, currencySymbol = '', onClose, onSaved }) {
  const [month, setMonth] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [view, setView] = useState('entries'); // entries | items
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all'); // all | added | used
  const [form, setForm] = useState(null); // { direction, preset }
  const [toast, setToast] = useState('');

  const load = useCallback(async (m) => {
    if (!restaurantId) return;
    setLoading(true); setError('');
    try {
      const r = await apiClient.getManualStock(restaurantId, m || '');
      setData(r); if (!m) setMonth(r.month);
    } catch (e) { setError(e.message || 'Could not load entries'); }
    setLoading(false);
  }, [restaurantId]);
  useEffect(() => { load(''); }, [load]);
  const goMonth = (m) => { setMonth(m); load(m); };

  // Close on Escape (only when no entry form is open).
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !form) onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [form, onClose]);

  const items = useMemo(() => (inventoryItems || []).filter(i => i && idOf(i) && i.status !== 'deleted')
    .sort((a, b) => String(a.name).localeCompare(String(b.name))), [inventoryItems]);
  // Items that sales already take stock from (recipe ingredient, or tracked "sold as is").
  const autoUsed = useMemo(() => {
    const m = new Map();
    (recipes || []).forEach(r => {
      if (r && r.isActive === false) return;
      (r?.ingredients || []).forEach(g => { if (g?.inventoryItemId) m.set(g.inventoryItemId, (m.get(g.inventoryItemId) || 0) + 1); });
    });
    return m;
  }, [recipes]);
  const autoNote = (item) => {
    if (!item) return '';
    const n = autoUsed.get(idOf(item)) || 0;
    if (n) return `Sales already take this from stock (${n} recipe${n > 1 ? 's' : ''}). Entering use here as well counts it twice.`;
    if (item.linkedMenuItemId) return 'Sales already take this from stock (sold as is). Entering use here as well counts it twice.';
    return '';
  };

  const entries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.entries || []).filter(e => (filter === 'all' || e.kind === filter) && (!q || String(e.itemName).toLowerCase().includes(q) || String(e.note).toLowerCase().includes(q)));
  }, [data, search, filter]);
  const itemRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.items || []).filter(i => !q || String(i.name).toLowerCase().includes(q) || String(i.category).toLowerCase().includes(q));
  }, [data, search]);
  const totals = useMemo(() => {
    const es = data?.entries || [];
    return {
      entries: es.length,
      addedItems: new Set(es.filter(e => e.kind === 'added').map(e => e.itemId)).size,
      usedItems: new Set(es.filter(e => e.kind === 'used').map(e => e.itemId)).size,
      usedValue: es.filter(e => e.kind === 'used').reduce((s, e) => s + (Number(e.totalCost) || 0), 0),
    };
  }, [data]);
  const isCurrentMonth = data && month === String(data.today || '').slice(0, 7);

  const card = { background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, padding: '12px 14px', flex: 1, minWidth: isMobile ? 'calc(50% - 6px)' : 150 };
  const btn = (bg) => ({ padding: '10px 16px', background: bg, color: '#fff', border: 'none', borderRadius: 10, fontSize: 13.5, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 });
  const ghost = { padding: '9px 14px', background: '#fff', color: '#374151', border: '1px solid #d1d5db', borderRadius: 10, fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 };
  const th = { textAlign: 'left', padding: '10px 12px', fontSize: 12, fontWeight: 700, color: '#6b7280', background: '#f9fafb', borderBottom: '1px solid #e5e7eb', whiteSpace: 'nowrap' };
  const td = { padding: '10px 12px', fontSize: 13.5, color: '#111827', borderBottom: '1px solid #f3f4f6', verticalAlign: 'top' };

  // On document.body, above the app's floating ☰ menu (z 10001) and help button — this page has its own back button.
  return createPortal(
    <div data-testid="manual-stock-view" style={{ position: 'fixed', inset: 0, zIndex: 10005, background: '#f8fafc', overflowY: 'auto' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: isMobile ? '12px 12px 80px' : '20px 24px 60px' }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
          <button type="button" onClick={onClose} style={ghost} data-testid="manual-stock-back"><FaArrowLeft size={12} /> Inventory</button>
          <div style={{ flex: 1, minWidth: 180 }}>
            <div style={{ fontSize: isMobile ? 18 : 22, fontWeight: 800, color: '#111827' }}>Manual stock</div>
            <div style={{ fontSize: 13, color: '#6b7280' }}>Add stock and enter what you use, by hand.</div>
          </div>
          {canEdit && <>
            <button type="button" style={btn(GREEN)} onClick={() => setForm({ direction: 'in' })} data-testid="manual-add"><FaPlus size={11} /> Add stock</button>
            <button type="button" style={btn(ORANGE)} onClick={() => setForm({ direction: 'out' })} data-testid="manual-use"><FaMinus size={11} /> Use stock</button>
          </>}
        </div>

        {toast && (
          <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#065f46', padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontSize: 13.5, display: 'flex', gap: 8 }}>
            <span style={{ flex: 1 }}>{toast}</span><button type="button" onClick={() => setToast('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#065f46' }}><FaTimes /></button>
          </div>
        )}

        {/* Month + download */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 14 }}>
          <button type="button" style={ghost} onClick={() => goMonth(shiftMonth(month, -1))} disabled={!month || loading} aria-label="Previous month"><FaChevronLeft size={11} /></button>
          <div style={{ minWidth: 150, textAlign: 'center', fontSize: 15, fontWeight: 700, color: '#111827' }} data-testid="manual-month">{monthLabel(month)}</div>
          <button type="button" style={{ ...ghost, opacity: isCurrentMonth ? 0.4 : 1 }} onClick={() => goMonth(shiftMonth(month, 1))} disabled={!month || loading || isCurrentMonth} aria-label="Next month"><FaChevronRight size={11} /></button>
          <div style={{ flex: 1 }} />
          <button type="button" style={ghost} disabled={!data || loading} onClick={() => exportManualStockExcel(data, restaurantName)} data-testid="manual-download">
            <FaDownload size={12} /> Download {monthLabel(month)}
          </button>
        </div>

        {/* Summary */}
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={card}><div style={{ fontSize: 12, color: '#6b7280' }}>Entries</div><div style={{ fontSize: 22, fontWeight: 800 }}>{totals.entries}</div></div>
          <div style={card}><div style={{ fontSize: 12, color: '#6b7280' }}>Items added</div><div style={{ fontSize: 22, fontWeight: 800, color: GREEN }}>{totals.addedItems}</div></div>
          <div style={card}><div style={{ fontSize: 12, color: '#6b7280' }}>Items used</div><div style={{ fontSize: 22, fontWeight: 800, color: ORANGE }}>{totals.usedItems}</div></div>
          {totals.usedValue > 0 && <div style={card}><div style={{ fontSize: 12, color: '#6b7280' }}>Value used</div><div style={{ fontSize: 22, fontWeight: 800 }}>{currencySymbol}{Math.round(totals.usedValue).toLocaleString()}</div></div>}
        </div>

        {/* View switch + search */}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ display: 'flex', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, padding: 3 }}>
            {[['entries', 'Entries'], ['items', 'By item']].map(([k, l]) => (
              <button key={k} type="button" onClick={() => setView(k)} style={{ padding: '7px 14px', border: 'none', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', background: view === k ? GREEN : 'transparent', color: view === k ? '#fff' : '#6b7280' }}>{l}</button>
            ))}
          </div>
          {view === 'entries' && (
            <select value={filter} onChange={e => setFilter(e.target.value)} style={{ padding: '8px 10px', border: '1px solid #d1d5db', borderRadius: 10, fontSize: 13, background: '#fff' }}>
              <option value="all">Added and used</option><option value="added">Added only</option><option value="used">Used only</option>
            </select>
          )}
          <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
            <FaSearch size={12} style={{ position: 'absolute', left: 11, top: 11, color: '#9ca3af' }} />
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search item" style={{ width: '100%', boxSizing: 'border-box', padding: '8px 10px 8px 30px', border: '1px solid #d1d5db', borderRadius: 10, fontSize: 13 }} />
          </div>
        </div>

        {error && <div style={{ background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', padding: '10px 14px', borderRadius: 10, marginBottom: 12, fontSize: 13.5 }}>{error}</div>}

        <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12, overflow: 'hidden' }}>
          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: '#6b7280', fontSize: 14 }}>Loading…</div>
          ) : view === 'entries' ? (
            entries.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#6b7280', fontSize: 14 }}>
                No entries in {monthLabel(month)}.{canEdit && isCurrentMonth ? ' Use “Add stock” or “Use stock” to make one.' : ''}
              </div>
            ) : isMobile ? (
              entries.map(e => (
                <div key={e.id} style={{ padding: '12px 14px', borderBottom: '1px solid #f3f4f6', display: 'flex', gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{e.itemName}</div>
                    <div style={{ fontSize: 12, color: '#6b7280' }}>{dayLabel(e.day)}{e.by ? ` · ${e.by}` : ''}{e.note ? ` · ${e.note}` : ''}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div style={{ fontWeight: 800, color: e.kind === 'used' ? ORANGE : GREEN }}>{e.kind === 'used' ? '−' : '+'}{fmtQty(e.quantity)} {e.unit}</div>
                    {e.stockAfter !== null && <div style={{ fontSize: 12, color: '#6b7280' }}>left {fmtQty(e.stockAfter)}</div>}
                  </div>
                </div>
              ))
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="manual-entries-table">
                <thead><tr><th style={th}>Date</th><th style={th}>Item</th><th style={{ ...th, textAlign: 'right' }}>Added</th><th style={{ ...th, textAlign: 'right' }}>Used</th><th style={{ ...th, textAlign: 'right' }}>Stock after</th><th style={th}>Note</th><th style={th}>By</th></tr></thead>
                <tbody>
                  {entries.map(e => (
                    <tr key={e.id}>
                      <td style={{ ...td, whiteSpace: 'nowrap', color: '#6b7280' }}>{dayLabel(e.day)}</td>
                      <td style={{ ...td, fontWeight: 600 }}>{e.itemName}{e.source === 'RECEIVE' && <span style={{ marginLeft: 6, fontSize: 11, color: '#6b7280', fontWeight: 500 }}>received</span>}</td>
                      <td style={{ ...td, textAlign: 'right', color: GREEN, fontWeight: 700, whiteSpace: 'nowrap' }}>{e.kind === 'added' ? `+${fmtQty(e.quantity)} ${e.unit}` : ''}</td>
                      <td style={{ ...td, textAlign: 'right', color: ORANGE, fontWeight: 700, whiteSpace: 'nowrap' }}>{e.kind === 'used' ? `−${fmtQty(e.quantity)} ${e.unit}` : ''}</td>
                      <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>{e.stockAfter === null ? '' : `${fmtQty(e.stockAfter)} ${e.unit}`}</td>
                      <td style={{ ...td, color: '#4b5563' }}>{e.note}</td>
                      <td style={{ ...td, color: '#6b7280', whiteSpace: 'nowrap' }}>{e.by}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          ) : (
            itemRows.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#6b7280', fontSize: 14 }}>No stock items yet. Add them on the Stock tab first.</div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse' }} data-testid="manual-items-table">
                  <thead><tr><th style={th}>Item</th><th style={{ ...th, textAlign: 'right' }}>Added in {monthLabel(month).split(' ')[0]}</th><th style={{ ...th, textAlign: 'right' }}>Used in {monthLabel(month).split(' ')[0]}</th><th style={{ ...th, textAlign: 'right' }}>Stock now</th>{canEdit && <th style={th} />}</tr></thead>
                  <tbody>
                    {itemRows.map(i => {
                      const low = i.currentStock <= i.minStock;
                      const inv = items.find(x => idOf(x) === i.id);
                      return (
                        <tr key={i.id}>
                          <td style={{ ...td, fontWeight: 600 }}>{i.name}{i.category && <div style={{ fontSize: 12, color: '#9ca3af', fontWeight: 400 }}>{i.category}</div>}</td>
                          <td style={{ ...td, textAlign: 'right', color: i.added ? GREEN : '#d1d5db', fontWeight: 700, whiteSpace: 'nowrap' }}>{i.added ? `+${fmtQty(i.added)} ${i.unit}` : '—'}</td>
                          <td style={{ ...td, textAlign: 'right', color: i.used ? ORANGE : '#d1d5db', fontWeight: 700, whiteSpace: 'nowrap' }}>{i.used ? `−${fmtQty(i.used)} ${i.unit}` : '—'}</td>
                          <td style={{ ...td, textAlign: 'right', fontWeight: 700, whiteSpace: 'nowrap', color: low ? '#dc2626' : '#111827' }}>{fmtQty(i.currentStock)} {i.unit}{low && <div style={{ fontSize: 11, fontWeight: 600 }}>low</div>}</td>
                          {canEdit && <td style={{ ...td, whiteSpace: 'nowrap', textAlign: 'right' }}>
                            {inv && <>
                              <button type="button" title="Add stock" onClick={() => setForm({ direction: 'in', preset: inv })} style={{ ...ghost, padding: '5px 10px', color: GREEN, borderColor: '#a7f3d0', marginRight: 6 }}><FaPlus size={10} /></button>
                              <button type="button" title="Use stock" onClick={() => setForm({ direction: 'out', preset: inv })} style={{ ...ghost, padding: '5px 10px', color: ORANGE, borderColor: '#fed7aa' }}><FaMinus size={10} /></button>
                            </>}
                          </td>}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          )}
        </div>
        {data?.truncated && <div style={{ fontSize: 12, color: '#6b7280', marginTop: 8 }}>Showing the latest 5,000 entries of this month.</div>}
      </div>

      {form && (
        <EntryForm
          direction={form.direction} preset={form.preset} items={items} today={data?.today} restaurantId={restaurantId}
          currencySymbol={currencySymbol} isMobile={isMobile} autoNote={autoNote}
          onClose={() => setForm(null)}
          onSaved={(msg) => { setForm(null); setToast(msg); load(month); onSaved?.(); }}
        />
      )}
    </div>
  , document.body);
}

// Add / use many items in one go: date, one line per item (quantity + unit), a note.
function EntryForm({ direction, preset, items, today, restaurantId, currencySymbol, isMobile, autoNote, onClose, onSaved }) {
  const out = direction === 'out';
  const color = out ? ORANGE : GREEN;
  const blank = (it) => ({ key: newRequestId(), itemId: it ? idOf(it) : '', quantity: '', unit: it ? unitChoices(it.unit)[0] : '', cost: '' });
  const [lines, setLines] = useState(() => [blank(preset)]);
  const [day, setDay] = useState(today || '');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [shortfalls, setShortfalls] = useState(null);
  const requestId = useRef(newRequestId());
  // A changed form is a new save (a retry of the same form keeps its id, so lines already saved are skipped).
  useEffect(() => { requestId.current = newRequestId(); }, [lines, day, note, direction]);
  const minDay = useMemo(() => { if (!today) return ''; const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - 62); return t.toISOString().slice(0, 10); }, [today]);
  const byId = useMemo(() => new Map(items.map(i => [idOf(i), i])), [items]);

  const setLine = (k, patch) => { setLines(ls => ls.map(l => (l.key === k ? { ...l, ...patch } : l))); setShortfalls(null); };
  const ready = lines.filter(l => l.itemId && Number(l.quantity) > 0);

  const save = async (allowBelowZero = false) => {
    setErr('');
    if (!ready.length) { setErr('Pick an item and enter how much.'); return; }
    if (lines.some(l => l.itemId && !(Number(l.quantity) > 0))) { setErr('Enter a quantity on every line, or remove the line.'); return; }
    setSaving(true);
    try {
      await apiClient.saveManualStock(restaurantId, {
        direction, date: day, note: note.trim(), requestId: requestId.current, allowBelowZero,
        lines: ready.map(l => ({ itemId: l.itemId, quantity: Number(l.quantity), unit: l.unit, ...(!out && l.cost !== '' ? { costPerUnit: Number(l.cost) } : {}) })),
      });
      onSaved(`${out ? 'Used' : 'Added'} ${ready.length} item${ready.length > 1 ? 's' : ''}${day && day !== today ? ` for ${dayLabel(day)}` : ''}.`);
    } catch (e) {
      if (e.status === 409 && e.data?.shortfalls) setShortfalls(e.data.shortfalls);
      else setErr(e.message || 'Could not save');
    }
    setSaving(false);
  };

  const input = { padding: '9px 10px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14, boxSizing: 'border-box', background: '#fff' };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 10, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', padding: isMobile ? 0 : 16 }}
      onClick={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
      <div data-testid="manual-entry-form" style={{ background: '#fff', width: '100%', maxWidth: 640, maxHeight: isMobile ? '92vh' : '88vh', overflowY: 'auto', borderRadius: isMobile ? '16px 16px 0 0' : 16, boxShadow: '0 20px 50px rgba(0,0,0,0.25)' }}>
        <div style={{ padding: '16px 18px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', gap: 10, position: 'sticky', top: 0, background: '#fff', zIndex: 1 }}>
          <span style={{ width: 30, height: 30, borderRadius: 999, background: color, color: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{out ? <FaMinus size={12} /> : <FaPlus size={12} />}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 17, fontWeight: 800 }}>{out ? 'Use stock' : 'Add stock'}</div>
            <div style={{ fontSize: 12.5, color: '#6b7280' }}>{out ? 'What was used — stock goes down.' : 'What came in — stock goes up.'}</div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#6b7280' }} aria-label="Close"><FaTimes size={16} /></button>
        </div>

        <div style={{ padding: '14px 18px', display: 'grid', gap: 12 }}>
          <label style={{ display: 'grid', gap: 4, maxWidth: 220 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#374151' }}>Date</span>
            <input type="date" value={day} max={today} min={minDay} onChange={e => setDay(e.target.value)} style={input} />
          </label>

          {lines.map((l, idx) => {
            const it = byId.get(l.itemId);
            const qty = Number(l.quantity) || 0;
            const inUnit = it ? toItemUnit(qty, l.unit, it) : 0;
            const stock = Number(it?.currentStock) || 0;
            const after = out ? stock - inUnit : stock + inUnit;
            const warn = out ? autoNote(it) : '';
            return (
              <div key={l.key} style={{ border: '1px solid #e5e7eb', borderRadius: 12, padding: 12, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                  <ItemPicker items={items} value={l.itemId} onChange={(id) => { const n = byId.get(id); setLine(l.key, { itemId: id, unit: n ? unitChoices(n.unit)[0] : '' }); }} autoFocus={idx === lines.length - 1 && !l.itemId} />
                  {lines.length > 1 && <button type="button" onClick={() => setLines(ls => ls.filter(x => x.key !== l.key))} style={{ background: 'none', border: 'none', color: '#9ca3af', cursor: 'pointer', padding: 6 }} aria-label="Remove line"><FaTimes /></button>}
                </div>
                {it && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input type="number" inputMode="decimal" min="0" step="any" value={l.quantity} onChange={e => setLine(l.key, { quantity: e.target.value })}
                      placeholder={out ? 'How much used' : 'How much'} style={{ ...input, width: 140 }} data-testid="manual-qty" />
                    <select value={l.unit} onChange={e => setLine(l.key, { unit: e.target.value })} style={{ ...input, width: 90 }}>
                      {unitChoices(it.unit).map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                    {!out && (
                      <input type="number" inputMode="decimal" min="0" step="any" value={l.cost} onChange={e => setLine(l.key, { cost: e.target.value })}
                        placeholder={`Cost per ${it.unit} (optional)`} title={`Cost per ${it.unit}`} style={{ ...input, width: 190 }} />
                    )}
                    <span style={{ fontSize: 12.5, color: '#6b7280' }}>
                      In stock {fmtQty(stock)} {it.unit}{qty > 0 && <> → <b style={{ color: after < 0 ? '#dc2626' : '#111827' }}>{fmtQty(after)} {it.unit}</b></>}
                    </span>
                  </div>
                )}
                {warn && <div style={{ fontSize: 12, color: '#92400e', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '6px 10px', display: 'flex', gap: 6 }}><FaExclamationTriangle size={12} style={{ marginTop: 2, flexShrink: 0 }} />{warn}</div>}
              </div>
            );
          })}

          <button type="button" onClick={() => setLines(ls => [...ls, blank(null)])} style={{ justifySelf: 'start', background: 'none', border: '1px dashed #9ca3af', borderRadius: 10, padding: '8px 14px', fontSize: 13, fontWeight: 600, color: '#374151', cursor: 'pointer' }}>
            + Another item
          </button>

          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 12.5, fontWeight: 700, color: '#374151' }}>Note (optional)</span>
            <input value={note} onChange={e => setNote(e.target.value)} maxLength={300} placeholder={out ? 'e.g. lunch prep' : 'e.g. from market'} style={input} />
          </label>

          {shortfalls && (
            <div style={{ background: '#fef2f2', border: '1px solid #fecaca', borderRadius: 10, padding: '10px 12px', fontSize: 13, color: '#991b1b', display: 'grid', gap: 6 }}>
              <b>More than what is in stock:</b>
              {shortfalls.map(s => <span key={s.itemId}>{s.name}: have {fmtQty(s.have)} {s.unit}, using {fmtQty(s.need)} {s.unit}</span>)}
              <span style={{ color: '#7f1d1d' }}>Check the amounts, or save anyway — stock will show below zero until you add more.</span>
              <button type="button" disabled={saving} onClick={() => save(true)} style={{ justifySelf: 'start', padding: '7px 12px', borderRadius: 8, border: '1px solid #dc2626', background: '#fff', color: '#b91c1c', fontWeight: 700, cursor: 'pointer' }}>Save anyway</button>
            </div>
          )}
          {err && <div style={{ fontSize: 13, color: '#b91c1c' }}>{err}</div>}
        </div>

        <div style={{ padding: '12px 18px 16px', borderTop: '1px solid #f3f4f6', display: 'flex', gap: 10, justifyContent: 'flex-end', position: 'sticky', bottom: 0, background: '#fff' }}>
          <button type="button" onClick={onClose} disabled={saving} style={{ padding: '10px 16px', background: '#fff', border: '1px solid #d1d5db', borderRadius: 10, fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>Cancel</button>
          <button type="button" onClick={() => save(false)} disabled={saving || !ready.length} data-testid="manual-save"
            style={{ padding: '10px 20px', background: ready.length ? color : '#d1d5db', color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: ready.length ? 'pointer' : 'default' }}>
            {saving ? 'Saving…' : `${out ? 'Use' : 'Add'}${ready.length > 1 ? ` ${ready.length} items` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

// Type-to-search item picker (stock lists run to hundreds of items).
function ItemPicker({ items, value, onChange, autoFocus }) {
  const sel = items.find(i => idOf(i) === value);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (s ? items.filter(i => String(i.name).toLowerCase().includes(s) || String(i.category || '').toLowerCase().includes(s)) : items).slice(0, 50);
  }, [items, q]);
  return (
    <div style={{ position: 'relative', flex: 1 }}>
      <input
        value={open ? q : (sel ? `${sel.name} (${sel.unit})` : '')}
        onFocus={() => { setOpen(true); setQ(''); }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={e => { setQ(e.target.value); setOpen(true); }}
        placeholder="Search item, e.g. aloo"
        autoFocus={autoFocus}
        data-testid="manual-item-picker"
        style={{ width: '100%', boxSizing: 'border-box', padding: '9px 10px', border: '1px solid #d1d5db', borderRadius: 8, fontSize: 14, fontWeight: sel && !open ? 600 : 400 }}
      />
      {open && (
        <div style={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, marginTop: 4, background: '#fff', border: '1px solid #e5e7eb', borderRadius: 10, boxShadow: '0 10px 24px rgba(0,0,0,0.12)', maxHeight: 260, overflowY: 'auto' }}>
          {list.length === 0 ? <div style={{ padding: '10px 12px', fontSize: 13, color: '#6b7280' }}>No item found. Add it on the Stock tab first.</div> : list.map(i => (
            <div key={idOf(i)} onMouseDown={(e) => { e.preventDefault(); onChange(idOf(i)); setOpen(false); }}
              style={{ padding: '9px 12px', fontSize: 13.5, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 10, background: idOf(i) === value ? '#f0fdf4' : '#fff' }}>
              <span>{i.name}{i.category && <span style={{ color: '#9ca3af', fontSize: 12 }}> · {i.category}</span>}</span>
              <span style={{ color: '#6b7280', fontSize: 12.5, whiteSpace: 'nowrap' }}>{fmtQty(Number(i.currentStock) || 0)} {i.unit}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
