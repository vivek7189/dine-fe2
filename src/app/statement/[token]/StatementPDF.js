// Customer statement as a real PDF file (Download PDF on the statement page) — no print dialog.
// Same data and order as the page. Amounts use the currency CODE (KES 1,000.00): the built-in PDF
// font has no ₹ sign (and no U+2212 minus — plain '-').
import { Document, Page, Text, View, StyleSheet } from '@react-pdf/renderer';

const s = StyleSheet.create({
  page: { padding: 32, fontSize: 9.5, fontFamily: 'Helvetica', color: '#0f172a' },
  name: { fontSize: 15, fontFamily: 'Helvetica-Bold' },
  muted: { color: '#64748b' },
  boxes: { flexDirection: 'row', marginTop: 12 },
  box: { flex: 1, backgroundColor: '#f8fafc', borderRadius: 6, padding: 8, marginRight: 6 },
  boxLabel: { fontSize: 8, color: '#64748b' },
  boxValue: { fontSize: 11, fontFamily: 'Helvetica-Bold', marginTop: 2 },
  table: { marginTop: 12, borderWidth: 1, borderColor: '#e2e8f0', borderRadius: 6 },
  head: { flexDirection: 'row', backgroundColor: '#f1f5f9', paddingVertical: 5, paddingHorizontal: 6, fontFamily: 'Helvetica-Bold', fontSize: 8.5, color: '#475569' },
  row: { flexDirection: 'row', paddingVertical: 5, paddingHorizontal: 6, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  cDate: { width: 62 },
  cDetails: { flex: 1, paddingRight: 6 },
  cAmt: { width: 84, textAlign: 'right' },
  cBal: { width: 84, textAlign: 'right' },
  item: { fontSize: 8, color: '#475569', marginTop: 1 },
  footer: { marginTop: 14, textAlign: 'center', fontSize: 8, color: '#94a3b8' },
});

export function niceDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function pdfMoney(code) {
  return (n) => {
    const v = Math.round((Number(n) || 0) * 100) / 100;
    try { return new Intl.NumberFormat('en', { style: 'currency', currency: code || 'INR', currencyDisplay: 'code', maximumFractionDigits: 2 }).format(v).replace(/ /g, ' '); }
    catch { return `${code || ''} ${v.toFixed(2)}`.trim(); }
  };
}

export default function StatementPDF({ st }) {
  const r = st.restaurant;
  const money = pdfMoney(r.currencyCode);
  const due = st.totals.closingBalance;
  return (
    <Document title={`Statement - ${st.customer.name || ''}`}>
      <Page size="A4" style={s.page}>
        <Text style={s.name}>{r.name}</Text>
        {(r.address || r.phone) ? <Text style={s.muted}>{[r.address, r.phone].filter(Boolean).join(' · ')}</Text> : null}
        <View style={{ marginTop: 10 }}>
          <Text style={{ fontFamily: 'Helvetica-Bold' }}>{st.customer.name}{st.customer.phone ? `  ·  ${st.customer.phone}` : ''}</Text>
          <Text style={s.muted}>Statement · {niceDate(st.period.from)} – {niceDate(st.period.to)}</Text>
        </View>
        <View style={s.boxes}>
          <View style={s.box}><Text style={s.boxLabel}>Total bills ({st.totals.bills})</Text><Text style={s.boxValue}>{money(st.totals.billed)}</Text></View>
          <View style={[s.box, { backgroundColor: '#f0fdf4' }]}><Text style={s.boxLabel}>Paid</Text><Text style={[s.boxValue, { color: '#047857' }]}>{money(st.totals.paid)}</Text></View>
          <View style={[s.box, { marginRight: 0, backgroundColor: due > 0 ? '#fef2f2' : '#f0fdf4' }]}><Text style={s.boxLabel}>Balance due</Text><Text style={[s.boxValue, { color: due > 0 ? '#b91c1c' : '#047857' }]}>{money(due)}</Text></View>
        </View>
        {st.openingBalance ? <Text style={[s.muted, { marginTop: 8 }]}>Opening balance on {niceDate(st.period.from)}: {money(st.openingBalance)}</Text> : null}

        <View style={s.table}>
          <View style={s.head} fixed>
            <Text style={s.cDate}>Date</Text><Text style={s.cDetails}>Details</Text><Text style={s.cAmt}>Amount</Text><Text style={s.cBal}>Balance</Text>
          </View>
          {st.entries.length === 0 && <View style={s.row}><Text style={s.muted}>No activity in this period.</Text></View>}
          {st.entries.map((e, i) => {
            const d = niceDate(e.localDate);
            if (e.type === 'bill') {
              return (
                <View key={i} style={s.row} wrap={false}>
                  <Text style={s.cDate}>{d}</Text>
                  <View style={s.cDetails}>
                    <Text>Bill #{e.orderNumber}</Text>
                    {(e.items || []).map((it, j) => (
                      <Text key={j} style={s.item}>{it.qty}× {it.name}{it.variant ? ` (${it.variant})` : ''}  —  {money(it.total)}</Text>
                    ))}
                    {e.paidOnBill > 0 ? <Text style={[s.item, { color: '#047857' }]}>paid {money(e.paidOnBill)}</Text> : null}
                    {e.notInBalance ? <Text style={[s.item, { color: '#b45309' }]}>due {money(e.dueNow)}</Text> : null}
                  </View>
                  <Text style={s.cAmt}>{money(e.amount)}</Text>
                  <Text style={[s.cBal, { color: '#b91c1c', fontFamily: 'Helvetica-Bold' }]}>{money(e.balanceAfter)}</Text>
                </View>
              );
            }
            if (e.type === 'payment') {
              return (
                <View key={i} style={[s.row, { backgroundColor: '#f0fdf4' }]} wrap={false}>
                  <Text style={s.cDate}>{d}</Text>
                  <Text style={[s.cDetails, { color: '#047857' }]}>Payment received{e.paymentMethod ? ` · ${e.paymentMethod}` : ''}</Text>
                  <Text style={[s.cAmt, { color: '#047857' }]}>-{money(e.amount)}</Text>
                  <Text style={[s.cBal, { fontFamily: 'Helvetica-Bold' }]}>{money(e.balanceAfter)}</Text>
                </View>
              );
            }
            return (
              <View key={i} style={s.row} wrap={false}>
                <Text style={s.cDate}>{d}</Text>
                <Text style={s.cDetails}>Adjustment{e.note ? ` · ${e.note}` : ''}</Text>
                <Text style={s.cAmt}>{e.change > 0 ? '+' : '-'}{money(Math.abs(e.change))}</Text>
                <Text style={[s.cBal, { fontFamily: 'Helvetica-Bold' }]}>{money(e.balanceAfter)}</Text>
              </View>
            );
          })}
        </View>
        <Text style={s.footer}>Shared by {r.name} · Powered by DineOpen</Text>
      </Page>
    </Document>
  );
}
