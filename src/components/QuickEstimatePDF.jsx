import { Document, Page, Text, View, StyleSheet } from "@react-pdf/renderer";
import { QUICK_ESTIMATE_TERMS } from "../lib/quickEstimate.js";
import { estimateTermParts } from "../lib/quickEstimateTerms.js";

const styles = StyleSheet.create({
  page: { padding: 38, paddingTop: 62, paddingBottom: 65, fontFamily: "Helvetica", color: "#172033", fontSize: 10 },
  brand: { fontSize: 25, fontWeight: 700, color: "#315ba8" },
  tagline: { fontSize: 10, fontWeight: 700, color: "#334155", marginTop: 3 },
  subtitle: { fontSize: 9, color: "#64748b", marginTop: 4 },
  payment: { fontSize: 9, color: "#475569", marginTop: 4 },
  title: { fontSize: 16, fontWeight: 700, marginTop: 16, marginBottom: 4 },
  note: { fontSize: 9, color: "#64748b", marginBottom: 15 },
  info: { flexDirection: "row", flexWrap: "wrap", marginBottom: 10 },
  infoItem: { width: "50%", marginBottom: 8 },
  label: { fontSize: 8, color: "#64748b", marginBottom: 3 },
  value: { fontSize: 10, fontWeight: 700 },
  tableHead: { flexDirection: "row", paddingHorizontal: 8, backgroundColor: "#eff2fa", borderBottomWidth: 1, borderColor: "#c1d0e8" },
  tableHeadText: { fontSize: 11, fontWeight: 700 },
  groupHead: { flexDirection: "row", paddingLeft: 5, paddingRight: 8, marginTop: 7, backgroundColor: "#eaf4ff", borderLeftWidth: 3, borderLeftColor: "#8bbce9", borderBottomWidth: 1, borderBottomColor: "#c6ddf5" },
  groupHeadAlt: { backgroundColor: "#dcecff" },
  groupTitle: { width: "48%", fontSize: 10, fontWeight: 700, color: "#204d73", paddingVertical: 8, paddingRight: 7, borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  groupQty: { width: "18%", borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  groupPrice: { width: "17%", borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  groupDetail: { width: "17%", fontSize: 8, fontWeight: 700, color: "#456b8d", textAlign: "right", paddingVertical: 8, paddingLeft: 7 },
  row: { flexDirection: "row", paddingHorizontal: 8, borderBottomWidth: 0.5, borderColor: "#dbe2ea" },
  desc: { width: "48%", paddingVertical: 8, paddingRight: 7, borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  qty: { width: "18%", textAlign: "right", paddingVertical: 8, paddingHorizontal: 7, borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  price: { width: "17%", textAlign: "right", paddingVertical: 8, paddingHorizontal: 7, borderRightWidth: 0.7, borderRightColor: "#cbd5e1" },
  amount: { width: "17%", textAlign: "right", paddingVertical: 8, paddingLeft: 7 },
  total: { marginTop: 10, padding: 13, backgroundColor: "#eff2fa", flexDirection: "row", justifyContent: "space-between", fontWeight: 700, fontSize: 14, color: "#315ba8" },
  term: { fontSize: 8.4, lineHeight: 1.4, marginBottom: 3, color: "#334155" },
  termTitle: { fontWeight: 700, marginTop: 16, marginBottom: 6, fontSize: 11 },
  termSection: { fontWeight: 700, marginTop: 5 },
  footer: { position: "absolute", bottom: 23, left: 38, right: 38, fontSize: 8, color: "#64748b", borderTopWidth: 0.5, borderColor: "#dbe2ea", paddingTop: 7 },
});

const rupiah = value => `Rp ${Number(value || 0).toLocaleString("id-ID")}`;

export default function QuickEstimatePDF({ estimate, customer, address, date, workLabel, documentTitle = `Estimasi Biaya ${workLabel}`, terms = QUICK_ESTIMATE_TERMS, footer = "Estimasi bukan penawaran final. Harga akhir mengikuti survei dan pemakaian aktual yang disetujui customer.", isManualOffer = false }) {
  const termsNeedPageBreak = estimate.rows.length >= 6 && terms.length >= 6;
  const renderTerms = () => terms.map((term, index) => { const { kind, spans } = estimateTermParts(term); return <Text key={index} minPresenceAhead={index === 0 ? 45 : undefined} style={[styles.term, kind === "title" ? styles.termTitle : kind === "section" ? styles.termSection : null, kind === "section" && spans.some(span => span.bold) ? { fontWeight: 400 } : null]}>{kind === "bullet" && "• "}{spans.map((span, partIndex) => <Text key={partIndex} style={{ fontWeight: span.bold ? 700 : undefined, fontStyle: span.italic ? "italic" : undefined }}>{span.text}</Text>)}</Text>; });
  return (
    <Document title={`${documentTitle} - ${customer || "Pelanggan"}`}>
      <Page size="A4" style={styles.page}>
        <Text fixed style={{ position: "absolute", top: 24, left: 38, fontSize: 9, color: "#64748b" }} render={({ pageNumber, totalPages }) => `${documentTitle} · ${customer || "Pelanggan"} · ${pageNumber}/${totalPages}`} />
        <Text style={styles.brand}>AClean Service</Text>
        <Text style={styles.tagline}>Profesional Air Conditioning Service</Text>
        <Text style={styles.subtitle}>Estimasi biaya · 0812-8989-8937 · aclean.id</Text>
        <Text style={styles.payment}>Payment : <Text style={{ fontWeight: 700, color: "#172033" }}>BCA 8830883011</Text> - <Text style={{ fontWeight: 700, color: "#172033" }}>Malda Retta</Text></Text>
        <Text style={styles.title}>{documentTitle}</Text>
        <Text style={styles.note}>Dokumen penawaran awal di luar quotation resmi AClean.</Text>
        <View style={styles.info}>
          <View style={styles.infoItem}><Text style={styles.label}>CUSTOMER</Text><Text style={styles.value}>{customer || "—"}</Text></View>
          <View style={styles.infoItem}><Text style={styles.label}>TANGGAL</Text><Text style={styles.value}>{date || "—"}</Text></View>
          <View style={styles.infoItem}><Text style={styles.label}>ALAMAT / LOKASI</Text><Text style={styles.value}>{address || "—"}</Text></View>
        </View>
        <View style={styles.tableHead}>
          <Text style={[styles.desc, styles.tableHeadText]}>Rincian pekerjaan</Text>
          <Text style={[styles.qty, styles.tableHeadText]}>Jumlah</Text>
          <Text style={[styles.price, styles.tableHeadText]}>Harga satuan</Text>
          <Text style={[styles.amount, styles.tableHeadText]}>Subtotal</Text>
        </View>
        {estimate.rows.map((row, index) => (
          <View key={`${row.label}-${index}`} wrap={false}>
            {row.groupTitle && <View style={[styles.groupHead, row.groupOrder % 2 ? styles.groupHeadAlt : null]}>
              <Text style={styles.groupTitle}>{row.groupTitle}</Text>
              <View style={styles.groupQty} />
              <View style={styles.groupPrice} />
              <Text style={styles.groupDetail}>{row.groupDetail}</Text>
            </View>}
            <View style={styles.row}>
              <Text style={styles.desc}>{row.label}</Text>
              <Text style={styles.qty}>{row.qty} {row.unit}</Text>
              <Text style={styles.price}>{rupiah(row.unitPrice)}</Text>
              <Text style={styles.amount}>{rupiah(row.total)}</Text>
            </View>
          </View>
        ))}
        <View style={styles.total} wrap={false}><Text>{isManualOffer ? "TOTAL PENAWARAN" : "PERKIRAAN TOTAL"}</Text><Text>{rupiah(estimate.total)}</Text></View>
        {!termsNeedPageBreak && renderTerms()}
        <Text fixed style={styles.footer}>{footer}</Text>
      </Page>
      {termsNeedPageBreak && <Page size="A4" style={styles.page}>
        <Text fixed style={{ position: "absolute", top: 24, left: 38, fontSize: 9, color: "#64748b" }} render={({ pageNumber, totalPages }) => `${documentTitle} · ${customer || "Pelanggan"} · ${pageNumber}/${totalPages}`} />
        {renderTerms()}
        <Text fixed style={styles.footer}>{footer}</Text>
      </Page>}
    </Document>
  );
}
