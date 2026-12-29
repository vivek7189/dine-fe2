'use client';

// Sales Summary → Charts tab: the same numbers as the other tabs, drawn as pictures
// (TSMC asked for pie charts, graphs and the hours of the day with the most sales).
// Payment / category / items / day-wise come from the summary the page already loaded;
// sales by hour comes from the Hourly Sales Report endpoint, fetched only when this tab is open.

import { useEffect, useState } from 'react';
import { PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import apiClient from '../lib/api';

// Fixed categorical order (validated for colour-blind separation); "Other" is always gray.
const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#6250d6'];
const OTHER = '#a8a7a1';
const BAR = '#9cc3f0';      // ordinary hour / item / day
const BAR_STRONG = '#2a78d6'; // busiest hours
const INK = '#0b0b0b';
const INK_2 = '#52514e';
const GRID = '#ecebe8';

const formatHour = (h) => {
  if (h === 0) return '12 AM';
  if (h < 12) return `${h} AM`;
  if (h === 12) return '12 PM';
  return `${h - 12} PM`;
};

// Top N slices by value, the rest folded into one gray "Other" slice.
function topWithOther(rows, n = 6) {
  const sorted = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value);
  if (sorted.length <= n) return sorted.map((r, i) => ({ ...r, color: SERIES[i] }));
  const head = sorted.slice(0, n - 1).map((r, i) => ({ ...r, color: SERIES[i] }));
  const rest = sorted.slice(n - 1);
  head.push({ name: `Other (${rest.length})`, value: rest.reduce((s, r) => s + r.value, 0), count: rest.reduce((s, r) => s + (r.count || 0), 0), color: OTHER });
  return head;
}

function Card({ title, subtitle, children }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-4 min-w-0 overflow-hidden">
      <div className="mb-3">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {subtitle && <p className="text-xs text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

function Empty({ text = 'No sales in this period' }) {
  return <div className="text-center text-sm text-gray-400 py-10">{text}</div>;
}

function ChartTip({ active, payload, label, render }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div style={{ background: '#fff', border: '1px solid #e5e7eb', borderRadius: 8, padding: '6px 10px', fontSize: 12, color: INK, boxShadow: '0 2px 8px rgba(0,0,0,.08)' }}>
      {render(payload[0].payload, label)}
    </div>
  );
}

// Donut + a legend list with the values (identity never by colour alone).
function DonutWithLegend({ data, formatCurrency, countLabel }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  if (!total) return <Empty />;
  return (
    <div className="flex flex-col sm:flex-row items-center gap-4">
      <div style={{ width: 180, height: 180, flex: '0 0 auto' }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={84} paddingAngle={data.length > 1 ? 1.5 : 0} stroke="#fff" strokeWidth={2} isAnimationActive={false}>
              {data.map((d) => <Cell key={d.name} fill={d.color} />)}
            </Pie>
            <Tooltip content={<ChartTip render={(d) => (<><b>{d.name}</b><br />{formatCurrency(d.value)} · {Math.round((d.value / total) * 1000) / 10}%{d.count != null ? ` · ${d.count} ${countLabel}` : ''}</>)} />} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div className="flex-1 w-full space-y-1.5">
        {data.map((d) => (
          <div key={d.name} className="flex items-center gap-2 text-sm">
            <span style={{ width: 10, height: 10, borderRadius: 3, background: d.color, flex: '0 0 auto' }} />
            <span className="text-gray-700 truncate flex-1">{d.name}</span>
            <span className="text-gray-500 tabular-nums">{Math.round((d.value / total) * 1000) / 10}%</span>
            <span className="text-gray-900 font-medium tabular-nums">{formatCurrency(d.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function SalesCharts({ summary, restaurantId, dateRange, subRestaurantId, formatCurrency, paymentLabel }) {
  const [hours, setHours] = useState(null);
  const [hoursError, setHoursError] = useState(false);

  const startDate = dateRange?.startDate;
  const endDate = dateRange?.endDate;
  useEffect(() => {
    if (!restaurantId || !startDate || !endDate) return;
    let cancelled = false;
    setHours(null); setHoursError(false);
    const options = { startDate, endDate };
    if (subRestaurantId) options.subRestaurantId = subRestaurantId;
    apiClient.getHourlySales(restaurantId, options)
      .then((res) => {
        if (cancelled) return;
        const payload = res?.data || res;
        const raw = payload?.hours || payload?.hourlyBreakdown;
        const byHour = Array.isArray(raw)
          ? raw.reduce((m, e, i) => { m[e && e.hour !== undefined ? e.hour : i] = e; return m; }, {})
          : (raw || {});
        const out = [];
        for (let h = 0; h < 24; h++) {
          const e = byHour[h] || byHour[String(h)] || {};
          out.push({ hour: h, label: formatHour(h), orders: Number(e.orders || e.count || 0), revenue: Number(e.revenue || e.amount || 0) });
        }
        setHours(out);
      })
      .catch(() => { if (!cancelled) setHoursError(true); });
    return () => { cancelled = true; };
  }, [restaurantId, startDate, endDate, subRestaurantId]);

  // ── Sales by hour: only the hours the restaurant actually trades (first → last hour with sales)
  let hourRows = [];
  let peakHours = [];
  if (hours) {
    const active = hours.filter((h) => h.revenue > 0 || h.orders > 0);
    if (active.length) {
      const first = active[0].hour;
      const last = active[active.length - 1].hour;
      hourRows = hours.filter((h) => h.hour >= first && h.hour <= last);
      peakHours = [...active].sort((a, b) => b.revenue - a.revenue || b.orders - a.orders).slice(0, 3).map((h) => h.hour);
    }
  }
  const peak = hourRows.find((h) => h.hour === peakHours[0]);

  // ── Payment mode
  const payments = topWithOther((summary?.paymentBreakdown || []).map((p) => ({
    name: paymentLabel ? paymentLabel(p.method) : p.method, value: Number(p.amount) || 0, count: Number(p.transactions) || 0,
  })));

  // ── Categories (top level only, so sub-categories aren't counted twice)
  const categories = topWithOther((summary?.categoryBreakdown || []).filter((c) => !c.depth).map((c) => ({
    name: c.category || 'Uncategorized', value: Number(c.revenue) || 0, count: Number(c.itemsSold) || 0,
  })));

  // ── Top items by sales
  const topItems = [...(summary?.items || [])]
    .filter((i) => Number(i.revenue) > 0)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8)
    .map((i) => ({ name: i.name, revenue: Number(i.revenue) || 0, quantity: Number(i.quantity) || 0 }));

  const days = (summary?.dailyRevenue || []).map((d) => ({
    date: d.date, label: String(d.date || '').slice(5), revenue: Number(d.revenue) || 0, orders: Number(d.orders) || 0,
  }));

  const money = (v) => formatCurrency(v);
  const compact = (v) => {
    const n = Number(v) || 0;
    if (Math.abs(n) >= 100000) return `${Math.round(n / 1000)}k`;
    if (Math.abs(n) >= 1000) return `${Math.round(n / 100) / 10}k`;
    return String(Math.round(n));
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 min-w-0">
      {/* Busiest hours — full width */}
      <div className="lg:col-span-2 min-w-0">
        <Card
          title="Sales by hour"
          subtitle={peak ? `Busiest hour: ${formatHour(peak.hour)} – ${formatHour((peak.hour + 1) % 24)} · ${money(peak.revenue)} · ${peak.orders} order${peak.orders === 1 ? '' : 's'}` : 'Which hours of the day bring the most sales'}
        >
          {hoursError ? <Empty text="Could not load hourly sales" />
            : !hours ? <div className="text-center text-sm text-gray-400 py-10">Loading…</div>
              : !hourRows.length ? <Empty />
                : (
                  <>
                    <div style={{ width: '100%', height: 220 }}>
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={hourRows} margin={{ top: 8, right: 4, left: -12, bottom: 0 }} barCategoryGap={2}>
                          <CartesianGrid vertical={false} stroke={GRID} />
                          <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK_2 }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={6} />
                          <YAxis tick={{ fontSize: 10, fill: INK_2 }} tickLine={false} axisLine={false} tickFormatter={compact} width={44} />
                          <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} content={<ChartTip render={(d) => (<><b>{formatHour(d.hour)} – {formatHour((d.hour + 1) % 24)}</b><br />{money(d.revenue)} · {d.orders} order{d.orders === 1 ? '' : 's'}</>)} />} />
                          <Bar dataKey="revenue" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                            {hourRows.map((h) => <Cell key={h.hour} fill={peakHours.includes(h.hour) ? BAR_STRONG : BAR} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    {peakHours.length > 1 && (
                      <div className="flex flex-wrap gap-2 mt-3">
                        <span className="text-xs text-gray-500 self-center">Top hours:</span>
                        {peakHours.map((h, i) => {
                          const row = hourRows.find((r) => r.hour === h);
                          return (
                            <span key={h} className="text-xs rounded-full px-2.5 py-1 bg-blue-50 text-gray-800 border border-blue-100">
                              {i + 1}. {formatHour(h)} · {money(row?.revenue || 0)}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </>
                )}
        </Card>
      </div>

      <Card title="Payment mode" subtitle="Share of sales by how customers paid">
        <DonutWithLegend data={payments} formatCurrency={money} countLabel="bills" />
      </Card>

      <Card title="Sales by category" subtitle="Share of item sales by menu category">
        <DonutWithLegend data={categories} formatCurrency={money} countLabel="items" />
      </Card>

      <Card title="Top items" subtitle="Best sellers by sales value">
        {!topItems.length ? <Empty /> : (
          <div style={{ width: '100%', height: Math.max(160, topItems.length * 30 + 20) }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={topItems} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }} barCategoryGap={4}>
                <CartesianGrid horizontal={false} stroke={GRID} />
                <XAxis type="number" tick={{ fontSize: 10, fill: INK_2 }} tickLine={false} axisLine={false} tickFormatter={compact} />
                <YAxis type="category" dataKey="name" width={110} tick={{ fontSize: 11, fill: INK }} tickLine={false} axisLine={false}
                  tickFormatter={(v) => (String(v).length > 16 ? `${String(v).slice(0, 15)}…` : v)} />
                <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} content={<ChartTip render={(d) => (<><b>{d.name}</b><br />{money(d.revenue)} · {d.quantity} sold</>)} />} />
                <Bar dataKey="revenue" fill={BAR_STRONG} radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card title="Sales by day" subtitle={days.length > 1 ? 'Total sales each day' : 'Pick 7 Days or 30 Days to see the trend'}>
        {days.length < 2 ? <Empty text="One day selected — choose 7 Days or 30 Days" /> : (
          <div style={{ width: '100%', height: 220 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days} margin={{ top: 8, right: 4, left: -12, bottom: 0 }} barCategoryGap={2}>
                <CartesianGrid vertical={false} stroke={GRID} />
                <XAxis dataKey="label" tick={{ fontSize: 10, fill: INK_2 }} tickLine={false} axisLine={{ stroke: GRID }} interval="preserveStartEnd" minTickGap={8} />
                <YAxis tick={{ fontSize: 10, fill: INK_2 }} tickLine={false} axisLine={false} tickFormatter={compact} width={44} />
                <Tooltip cursor={{ fill: 'rgba(0,0,0,0.04)' }} content={<ChartTip render={(d) => (<><b>{d.date}</b><br />{money(d.revenue)} · {d.orders} order{d.orders === 1 ? '' : 's'}</>)} />} />
                <Bar dataKey="revenue" fill={BAR_STRONG} radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>
    </div>
  );
}
