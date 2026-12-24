import { memo, useState, useMemo, useEffect, useRef } from "react";
import PaymentInboxHealthPanel from "../components/PaymentInboxHealthPanel.jsx";
import PaymentEvidencePreview from "../components/PaymentEvidencePreview.jsx";
import { isPaymentInboxSuggestion } from "../lib/paymentMediaPolicy.js";
import { fetchPendingPaymentSuggestions } from "../lib/paymentInbox.js";
import { cs } from "../theme/cs.js";
import { statusColor, INVOICE_UNPAID_STATUSES } from "../constants/status.js";
import { smartSearchNormalize, samePhone, formatPhone } from "../lib/phone.js";
import { useAppContext } from "../context/AppContext.js";
import { categoryOf, LINE_CATEGORY, selectedPph23Rate } from "../lib/invoicing.js";
import { downloadCsv } from "../lib/exportUtils.js";
import { acknowledgePaidInvoicesWithoutProofAtomic } from "../data/writes.js";
import { dismissedProofsForInvoice, invoiceProofAction, pendingProofsForInvoice } from "../lib/paymentEvidence.js";
import { confirmInvoiceWaProof } from "../lib/invoiceWaProof.js";
import { confirmInvoiceWaAllocation } from "../lib/invoiceWaAllocation.js";
import { confirmInvoiceWaWithholding, invoiceCashReceived, paymentWithholdingReview } from "../lib/paymentWithholding.js";
import PaymentWithholdingReview from "../components/PaymentWithholdingReview.jsx";
import { combinedTransferReview, confirmInvoiceWaCombinedTransfer } from "../lib/paymentCombinedTransfer.js";
import PaymentCombinedTransferReview from "../components/PaymentCombinedTransferReview.jsx";
import InvoiceSettlementReview from "../components/InvoiceSettlementReview.jsx";
import { getLocalDate as localDateWIB } from "../lib/dateTime.js";
import { groupInvoiceBalance, groupPaymentProof } from "../lib/groupPayment.js";
import AcUnitInvoiceModal from "./AcUnitInvoiceModal.jsx";
import QuotationView from "./QuotationView.jsx";
import { BlobProvider } from "@react-pdf/renderer";
import QuotationPDF from "../components/QuotationPDF.jsx";

// ── Modal Lampirkan Bukti Bayar manual ──────────────────────────────────────
// 3 sumber: (WA) pilih saran PENDING yang belum terhubung atau terhubung ke invoice ini,
// termasuk saran yang pernah diabaikan untuk invoice yang sama dan diperiksa ulang,
// (URL) tempel link, (UPLOAD) file. Sumber WA memakai satu RPC untuk bukti +
// pelunasan + ledger; URL/upload tetap melalui markPaid atau attach-only.
export function AttachProofModal({ inv, fotoSrc, apiHeaders, supabase, markPaid, setInvoicesData, setOrdersData, setPaymentSuggestions, onSuggestionResolved, showNotif, currentUser, auditUserName, addAgentLog, fmt, onClose }) {
  const [partialProofMode, setPartialProofMode] = useState(false);
  const [allocationUncertain, setAllocationUncertain] = useState(false);
  const [tab, setTab] = useState("wa");
  const [suggs, setSuggs] = useState([]);
  const [loadingSuggs, setLoadingSuggs] = useState(true);
  const [search, setSearch] = useState("");
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [selSugg, setSelSugg] = useState(null);
  const [reviewAcknowledged, setReviewAcknowledged] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [acceptWithholding, setAcceptWithholding] = useState(false);
  const [withholdingNote, setWithholdingNote] = useState("");
  const [transferDate, setTransferDate] = useState(localDateWIB);
  const [urlInput, setUrlInput] = useState("");
  const [uploadedUrl, setUploadedUrl] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const confirmationRef = useRef({ busy: false, id: null });
  const closeModal = () => { if (!busy) onClose(); };

  const invTail = (inv.phone || "").replace(/\D/g, "").slice(-9);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingSuggs(true);
      try {
        const rows = [];
        for (let from = 0; ; from += 200) {
          const { data, error } = await supabase
            .from("payment_suggestions")
            .select("id, phone, sender_name, amount, bank, transfer_date, image_url, created_at, invoice_id, match_source, raw_message, status, validation_status, ai_extraction_id, restored_from_archive_at")
            .eq("status", "PENDING")
            .or(`invoice_id.is.null,invoice_id.eq.${inv.id}`)
            .not("image_url", "is", null)
            .order("created_at", { ascending: false })
            .range(from, from + 199);
          if (error) throw error;
          rows.push(...(data || []).filter(isPaymentInboxSuggestion));
          if (cancelled || (data || []).length < 200) break;
        }
        // A proof previously dismissed for this exact invoice stays out of
        // automatic suggestions, but the Owner can deliberately re-review it.
        const { data: dismissed, error: dismissedError } = await supabase
          .from("payment_suggestions")
          .select("id, phone, sender_name, amount, bank, transfer_date, image_url, created_at, invoice_id, match_source, raw_message, status, validation_status, ai_extraction_id")
          .eq("status", "DISMISSED").eq("validation_status", "PENDING").eq("invoice_id", inv.id)
          .not("image_url", "is", null)
          .order("created_at", { ascending: false }).limit(20);
        if (dismissedError) throw dismissedError;
        rows.push(...(dismissed || []));
        if (!cancelled) {
          setSuggs(rows);
          if (inv.initialSuggestionId) {
            const selected = rows.find(row => row.id === inv.initialSuggestionId) || null;
            setSelSugg(selected);
            const parsed = selected?.transfer_date ? new Date(selected.transfer_date) : null;
            if (parsed && Number.isFinite(parsed.getTime())) setTransferDate(new Date(parsed.getTime() + 7 * 3600000).toISOString().slice(0, 10));
          }
        }
      } catch (error) {
        if (!cancelled) {
          setSuggs([]);
          showNotif("Gagal memuat bukti WA: " + error.message);
        }
      }
      finally { if (!cancelled) setLoadingSuggs(false); }
    })();
    return () => { cancelled = true; };
  }, [supabase, inv.id, inv.initialSuggestionId, showNotif]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qd = q.replace(/\D/g, "");
    let list = suggs;
    if (q) list = list.filter(s =>
      (s.sender_name || "").toLowerCase().includes(q) ||
      (qd && (s.phone || "").replace(/\D/g, "").includes(qd)) ||
      (qd && String(s.amount || "").includes(qd))
    );
    // Bukti dari nomor invoice ini diutamakan tampil di atas
    return [...list].sort((a, b) => {
      const am = invTail && (a.phone || "").replace(/\D/g, "").endsWith(invTail) ? 0 : 1;
      const bm = invTail && (b.phone || "").replace(/\D/g, "").endsWith(invTail) ? 0 : 1;
      return am - bm;
    });
  }, [suggs, search, invTail]);

  // Kompres + downscale dulu (canvas) — bukti HP bisa 3-8MB; tanpa ini bisa kena
  // limit body Vercel ~4.5MB → upload gagal. 1600px @ q0.72 cukup jelas baca nominal.
  const compressImg = (file) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const MAX = 1600;
        const sc = Math.min(1, MAX / Math.max(img.width, img.height));
        const w = Math.round(img.width * sc), h = Math.round(img.height * sc);
        const c = document.createElement("canvas"); c.width = w; c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(c.toDataURL("image/jpeg", 0.72));
      };
      img.onerror = () => reject(new Error("File bukan gambar yang valid"));
      img.src = ev.target.result;
    };
    fr.onerror = () => reject(new Error("Gagal membaca file"));
    fr.readAsDataURL(file);
  });

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const base64 = await compressImg(file);
      const resp = await fetch("/api/upload-foto", {
        method: "POST", headers: { ...(await apiHeaders()) },
        body: JSON.stringify({ base64, filename: `proof_${inv.id}_${Date.now()}.jpg`, reportId: "bukti-" + inv.id, mimeType: "image/jpeg" }),
      });
      const d = await resp.json();
      if (d.success && d.url) {
        setUploadedUrl(d.url); setReviewAcknowledged(false);
        if (inv.status !== "PAID" && d.key && !hasEarlierWaProof) {
          try {
            const queued = await fetch("/api/payment-media-manual-upload", {
              method: "POST", headers: { ...(await apiHeaders()), "Content-Type": "application/json" },
              body: JSON.stringify({ invoiceId: inv.id, r2Key: d.key }),
            });
            const outcome = await queued.json();
            if (!queued.ok) throw new Error(outcome.error || "Antrean AI gagal");
            setUploadedUrl(outcome.proofUrl);
            showNotif(outcome.queued
              ? "✅ Bukti tersimpan di R2 dan masuk antrean pemeriksaan AI. Verifikasi pembayaran tetap manual."
              : "✅ Bukti sudah diproses sebelumnya. Periksa Pending AI atau lampirkan manual.");
          } catch (queueError) {
            showNotif("⚠️ Bukti tersimpan, tetapi AI belum terantre: " + queueError.message + ". File tetap dapat dilampirkan manual.");
          }
        } else showNotif("✅ Bukti terupload");
      }
      else showNotif("❌ Upload gagal: " + (d.error || "unknown"));
    } catch (err) { showNotif("❌ " + err.message); }
    finally { setUploading(false); e.target.value = ""; }
  };

  const chosenUrl = tab === "wa" ? (selSugg?.image_url || "") : tab === "url" ? urlInput.trim() : uploadedUrl;
  const needsManualReview = tab === "wa" && !!selSugg && (selSugg.match_source === "wa_image_review" || selSugg.restored_from_archive_at || selSugg.status === "DISMISSED"
    || !Number(selSugg.amount) || !samePhone(selSugg.phone, inv.phone));
  const alreadyPaid = inv.status === "PAID";
  const hasAmountDifference = tab === "wa" && !alreadyPaid && Number(selSugg?.amount) > 0
    && Number(selSugg.amount) !== Number(inv.total) - Number(inv.paid_amount || 0);
  const hasExcessTransfer = hasAmountDifference && Number(selSugg.amount) > Number(inv.total) - Number(inv.paid_amount || 0);
  const remainingBalance = Number(inv.total) - Number(inv.paid_amount || 0);
  const hasEarlierWaProof = inv.status === "PARTIAL_PAID" && !!inv.payment_proof_url
    && !["verified-no-proof", "verified-manual-no-proof"].includes(inv.payment_proof_url);
  const useManualFollowup = tab !== "wa" && hasEarlierWaProof;
  const useWaAllocation = tab === "wa" && !alreadyPaid && (partialProofMode ||
    (hasEarlierWaProof && Number(selSugg?.amount) === remainingBalance));
  const allocationNeedsReview = !!selSugg && (selSugg.status === "DISMISSED" || !samePhone(selSugg.phone, inv.phone));
  const allocationAllowed = !!selSugg && (selSugg.status === "PENDING" || (selSugg.status === "DISMISSED" && selSugg.invoice_id === inv.id))
    && (selSugg.validation_status ?? "PENDING") === "PENDING"
    && (!allocationNeedsReview || (!!selSugg.phone && !!inv.phone && reviewReason.trim().length >= 10))
    && Number.isSafeInteger(Number(selSugg.amount)) && Number(selSugg.amount) > 0
    && Number(selSugg.amount) <= remainingBalance && !Number(inv.withheld_amount || 0);
  const withholdingReview = paymentWithholdingReview(inv, selSugg);
  const combinedReview = combinedTransferReview(inv, selSugg);
  const canConfirm = !!chosenUrl && reviewAcknowledged && !busy && !allocationUncertain
    && (!hasEarlierWaProof || useWaAllocation || useManualFollowup || (hasAmountDifference && (hasExcessTransfer ? combinedReview.eligible : withholdingReview.eligible)))
    && (useWaAllocation
      ? allocationAllowed && (partialProofMode ? Number(selSugg.amount) < remainingBalance : Number(selSugg.amount) === remainingBalance)
      : !hasAmountDifference || ((hasExcessTransfer ? combinedReview.eligible : withholdingReview.eligible)
        && acceptWithholding && withholdingNote.trim().length >= 10 && !!transferDate));

  const confirm = async () => {
    if (confirmationRef.current.busy) return;
    if (!chosenUrl) { showNotif("⚠️ Pilih/isi bukti bayar dulu"); return; }
    if (needsManualReview && !reviewAcknowledged) { showNotif("⚠️ Buka dan periksa file sebelum melampirkan bukti yang belum dikenali AI"); return; }
    if (!canConfirm) { showNotif("⚠️ Periksa selisih, konfirmasi alokasi/potongan dan isi catatan terlebih dahulu"); return; }
    confirmationRef.current.busy = true;
    setBusy(true);
    let committed = false;
    try {
      if (useManualFollowup) {
        confirmationRef.current.id ||= crypto.randomUUID();
        let result;
        try {
          const response = await supabase.rpc("confirm_invoice_manual_followup_atomic", {
            p_id: confirmationRef.current.id, p_invoice_id: inv.id, p_proof_url: chosenUrl,
            p_previous_proof_url: inv.payment_proof_url, p_expected_amount: remainingBalance,
          });
          if (response.error) throw response.error;
          const [invoiceRead, receiptRead, paymentRead] = await Promise.all([
            supabase.from("invoices").select("id,status,total,paid_amount,remaining_amount,payment_proof_url,job_id").eq("id", inv.id).single(),
            supabase.from("invoice_manual_proof_receipts").select("id,invoice_id,amount,proof_url,previous_proof_url").eq("id", confirmationRef.current.id).single(),
            supabase.from("invoice_payments").select("id,invoice_id,amount").eq("id", confirmationRef.current.id).single(),
          ]);
          if (invoiceRead.error || receiptRead.error || paymentRead.error) throw new Error("Hasil pembayaran belum dapat dibaca ulang");
          result = invoiceRead.data;
          const receipt = receiptRead.data;
          if (result?.id !== inv.id || result.status !== "PAID" || Number(result.remaining_amount) !== 0
            || Number(result.paid_amount) !== Number(inv.total) || result.payment_proof_url !== chosenUrl
            || paymentRead.data?.id !== confirmationRef.current.id || paymentRead.data.invoice_id !== inv.id || Number(paymentRead.data.amount) !== remainingBalance
            || receipt?.id !== confirmationRef.current.id || receipt.invoice_id !== inv.id || Number(receipt.amount) !== remainingBalance
            || receipt.proof_url !== chosenUrl || receipt.previous_proof_url !== inv.payment_proof_url) {
            throw new Error("Hasil pembayaran belum cocok dengan bukti dan saldo");
          }
        } catch (error) { setAllocationUncertain(true); throw error; }
        committed = true;
        setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...result } : i));
        setOrdersData?.(prev => prev.map(order => (order.id === result.job_id || order.invoice_id === inv.id) && order.status !== "CANCELLED" ? { ...order, status: "PAID" } : order));
        showNotif(`✅ Bukti pelunasan tersimpan; ${inv.id} lunas.`);
        onClose();
        return;
      }
      if (tab === "wa") {
        confirmationRef.current.id ||= crypto.randomUUID();
        if (useWaAllocation) {
          let result;
          try {
            result = await confirmInvoiceWaAllocation({ supabase, invoice: inv, suggestion: selSugg,
              requestId: confirmationRef.current.id, partial: partialProofMode, reviewReason });
          } catch (error) {
            setAllocationUncertain(true);
            throw error;
          }
          committed = true;
          setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...result.invoice } : i));
          if (result.invoice.status === "PAID") setOrdersData?.(prev => prev.map(order =>
            (order.id === result.invoice.job_id || order.invoice_id === inv.id) && order.status !== "CANCELLED"
              ? { ...order, status: "PAID" } : order));
          setPaymentSuggestions?.(prev => prev.filter(p => p.id !== selSugg.id));
          onSuggestionResolved?.(selSugg.id);
          if (selSugg.ai_extraction_id) {
            try {
              const { error } = await supabase.from("ai_extractions")
                .update({ status: "approved", linked_table: "invoices", linked_id: inv.id })
                .eq("id", selSugg.ai_extraction_id);
              if (error) throw error;
            } catch (error) {
              addAgentLog?.("PAYMENT_AI_AUDIT_FAILED", `${inv.id} pembayaran tersimpan; audit AI perlu diperbarui: ${error.message}`, "WARNING");
            }
          }
          showNotif(result.invoice.status === "PAID"
            ? `✅ Bukti WA tersimpan; total pembayaran ${fmt(result.invoice.paid_amount)}. ${inv.id} lunas.`
            : `✅ Bukti DP ${fmt(result.amount)} tercatat; sisa ${fmt(result.invoice.remaining_amount)}. Invoice belum lunas.`);
          onClose();
          return;
        }
        const reviewedArgs = { supabase, invoice: inv, suggestion: selSugg, requestId: confirmationRef.current.id,
          paidAt: transferDate, note: withholdingNote, reviewAcknowledged: acceptWithholding && reviewAcknowledged };
        const result = hasExcessTransfer
          ? await confirmInvoiceWaCombinedTransfer(reviewedArgs)
          : hasAmountDifference ? await confirmInvoiceWaWithholding(reviewedArgs)
          : await confirmInvoiceWaProof({ supabase, invoiceId: inv.id, suggestion: selSugg,
            requestId: confirmationRef.current.id, reviewAcknowledged,
            actorName: auditUserName ? auditUserName() : currentUser?.name });
        committed = true;
        setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...result.invoice } : i));
        const orderMap = new Map(result.orders.map(o => [o.id, o]));
        setOrdersData?.(prev => prev.map(o => orderMap.get(o.id) || o));
        setPaymentSuggestions?.(prev => prev.filter(p => p.id !== selSugg.id));
        onSuggestionResolved?.(selSugg.id);
        if (selSugg.ai_extraction_id) {
          try {
            const { error } = await supabase.from("ai_extractions").update({ status: "approved", linked_table: "invoices", linked_id: inv.id }).eq("id", selSugg.ai_extraction_id);
            if (error) throw error;
          } catch (error) {
            addAgentLog?.("PAYMENT_AI_AUDIT_FAILED", `${inv.id} pembayaran tersimpan; audit AI perlu diperbarui: ${error.message}`, "WARNING");
          }
        }
        addAgentLog?.("INVOICE_WA_PROOF_VERIFIED", `Bukti ${selSugg.id} diverifikasi atomik untuk ${inv.id}`, "SUCCESS");
        showNotif(result.attach_only ? "✅ Bukti dilampirkan; pembayaran tidak dicatat ulang" : hasExcessTransfer
          ? `✅ ${inv.id} lunas: ${fmt(result.payment.amount)} dialokasikan; ${fmt(result.payment.combined_transfer_detail.unallocated_amount)} belum dialokasikan ke invoice ini`
          : hasAmountDifference
          ? `✅ ${inv.id} lunas: kas ${fmt(result.payment.amount)} + potongan PPh estimasi ${fmt(result.payment.withheld_amount)}`
          : `✅ Bukti diverifikasi & ${inv.id} lunas`);
        onClose();
        return;
      }
      const { data: freshInv, error: freshError } = await supabase.from("invoices")
        .select("status,payment_proof_url").eq("id", inv.id).single();
      if (freshError || !freshInv) throw freshError || new Error("Invoice tidak ditemukan");
      const action = invoiceProofAction(freshInv);
      if (action === "already_attached") throw new Error("Bukti sudah terpasang pada invoice ini. Muat ulang halaman sebelum melanjutkan.");
      if (action === "unavailable") throw new Error("Status invoice sudah berubah. Muat ulang halaman sebelum melanjutkan.");
      const srcNote = tab === "url" ? "Bukti dilampirkan manual (URL)" : "Bukti dilampirkan manual (upload)";

      if (action === "attach_only") {
        // Invoice sudah lunas: lampirkan bukti tanpa mencatat pembayaran lagi.
        // Kondisi pada update mencegah bukti yang dipasang admin lain tertimpa.
        const { data: updated, error } = await supabase.from("invoices")
          .update({ payment_proof_url: chosenUrl, updated_at: new Date().toISOString() })
          .eq("id", inv.id).eq("status", "PAID")
          .or("payment_proof_url.is.null,payment_proof_url.eq.,payment_proof_url.eq.verified-no-proof,payment_proof_url.eq.verified-manual-no-proof")
          .select("id");
        if (error || !updated?.length) throw error || new Error("Bukti sudah berubah. Muat ulang halaman sebelum melanjutkan.");
        setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, payment_proof_url: chosenUrl } : i));
      } else {
        // Belum lunas → tandai lunas sekaligus simpan bukti.
        // markPaid TIDAK melempar error saat gagal (hanya notif+return), jadi verifikasi
        // ke DB sebelum lanjut — cegah "false success" & resolve suggestion yang menyesatkan.
        await markPaid({ ...inv, status: freshInv.status }, "transfer", srcNote, false, chosenUrl);
        const { data: chk, error: chkError } = await supabase.from("invoices")
          .select("status,payment_proof_url").eq("id", inv.id).single();
        if (chkError || chk?.status !== "PAID" || chk?.payment_proof_url !== chosenUrl) {
          throw chkError || new Error("Invoice belum lunas dengan bukti ini. Periksa status terbaru sebelum mencoba lagi.");
        }
      }

      addAgentLog?.("INVOICE_PROOF_ATTACHED", `Bukti bayar dilampirkan manual ke ${inv.id} (${tab})${action === "attach_only" ? "" : " + tandai lunas"}`, "SUCCESS");
      showNotif(`✅ Bukti dilampirkan${action === "attach_only" ? "" : ` & ${inv.id} ditandai lunas`}`);
      onClose();
    } catch (err) { showNotif((committed ? "⚠️ Pembayaran sudah tersimpan; pembaruan tampilan gagal. Muat ulang: " : "❌ Verifikasi belum dapat dipastikan; periksa riwayat sebelum mengulang: ") + (err.message || err)); }
    finally { confirmationRef.current.busy = false; setBusy(false); }
  };

  const tabBtn = (k, label) => (
    <button disabled={busy || allocationUncertain}
      onClick={() => { setTab(k); setReviewAcknowledged(false); setPartialProofMode(false); }} style={{
      flex: 1, padding: "8px 10px", fontSize: 12, fontWeight: 700, cursor: "pointer",
      background: tab === k ? cs.accent : cs.card, color: tab === k ? "#fff" : cs.muted,
      border: "1px solid " + (tab === k ? cs.accent : cs.border), borderRadius: 8,
    }}>{label}</button>
  );

  return (
    <div style={{ position: "fixed", inset: 0, background: "#000c", zIndex: 600, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }} onClick={closeModal}>
      <div onClick={e => e.stopPropagation()} style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 16, padding: 18, width: "100%", maxWidth: 520, maxHeight: "90vh", overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 4 }}>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>{inv.initialSuggestionId ? "🔎 Periksa & Lampirkan Bukti WA" : inv.alternateProof ? "🔗 Cari / Lampirkan Bukti Lain" : "🔗 Lampirkan Bukti Bayar"}</div>
            <div style={{ fontSize: 12, color: cs.muted, marginTop: 2 }}>{inv.id} · {inv.customer} · {fmt(inv.total)}{alreadyPaid ? " · sudah PAID" : ""}</div>
            <div style={{ fontSize: 11, color: cs.muted, marginTop: 3 }}>{alreadyPaid ? "Simpan bukti saja; pembayaran tidak dicatat ulang." : "Periksa pengirim dan nominal sebelum mencatat pembayaran."}</div>
          </div>
          <button disabled={busy} onClick={closeModal} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>

        <div style={{ display: "flex", gap: 6, margin: "12px 0" }}>
          {tabBtn("wa", "📱 Dari WA Monitor")}
          {tabBtn("url", "🔗 Tempel URL")}
          {tabBtn("upload", "📤 Upload")}
        </div>
        {hasEarlierWaProof && <div style={{ color: cs.muted, fontSize: 11 }}>Invoice ini sudah memiliki bukti DP. Untuk bukti WA berikutnya, pilih dari WA Monitor; bukti sebelumnya tetap tersedia di Riwayat Bayar.</div>}

        {tab === "wa" && (
          <div>
            <input value={search} onChange={e => setSearch(e.target.value)} placeholder="🔍 Cari nama / nomor / jumlah…"
              style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 8, padding: "8px 12px", color: cs.text, fontSize: 12, outline: "none", boxSizing: "border-box", marginBottom: 8 }} />
            {loadingSuggs ? (
              <div style={{ color: cs.muted, fontSize: 12, padding: 12, textAlign: "center" }}>Memuat bukti…</div>
            ) : filtered.length === 0 ? (
              <div style={{ color: cs.muted, fontSize: 12, padding: 12, textAlign: "center" }}>Tidak ada bukti WA yang tersedia untuk invoice ini.</div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(150px,1fr))", gap: 8, maxHeight: 320, overflowY: "auto" }}>
                {filtered.slice(0, visibleLimit).map(s => {
                  const sel = selSugg?.id === s.id;
                  const sameNo = invTail && (s.phone || "").replace(/\D/g, "").endsWith(invTail);
                  return (
                    <div key={s.id} onClick={() => {
                      if (confirmationRef.current.busy || allocationUncertain) return;
                      setPartialProofMode(false);
                      confirmationRef.current.id = null; setSelSugg(sel ? null : s); setReviewAcknowledged(false); setReviewReason(""); setAcceptWithholding(false); setWithholdingNote("");
                      const parsed = s.transfer_date ? new Date(s.transfer_date) : null;
                      setTransferDate(parsed && Number.isFinite(parsed.getTime()) ? new Date(parsed.getTime() + 7 * 3600000).toISOString().slice(0, 10) : localDateWIB());
                    }}
                      style={{ border: "2px solid " + (sel ? cs.green : cs.border), borderRadius: 10, overflow: "hidden", cursor: "pointer", background: cs.card }}>
                      <div style={{ position: "relative", width: "100%", height: 100, background: "#0008" }}>
                        {s.image_url?.toLowerCase().includes(".pdf")
                          ? <div style={{ padding: 22, color: cs.text, textAlign: "center" }}>📄 PDF · buka file</div>
                          : <img src={fotoSrc(s.image_url)} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                        {sel && <div style={{ position: "absolute", top: 4, right: 4, background: cs.green, color: "#fff", borderRadius: 99, width: 20, height: 20, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12 }}>✓</div>}
                        {sameNo && <div style={{ position: "absolute", top: 4, left: 4, background: "#22c55e", color: "#fff", fontSize: 8, padding: "1px 5px", borderRadius: 99, fontWeight: 700 }}>nomor sama</div>}
                      </div>
                      <div style={{ padding: "6px 8px" }}>
                        <div style={{ fontSize: 11, fontWeight: 700, color: cs.text, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.sender_name || s.phone || "—"}</div>
                        <div style={{ fontSize: 10, color: cs.muted }}>{s.amount ? fmt(Number(s.amount)) : "—"} · {s.bank || "?"}</div>
                        <div style={{ fontSize: 9, color: cs.muted }}>{(s.created_at || "").slice(0, 10)} · {s.phone}</div>
                        {s.match_source === "wa_image_review" && <div style={{ fontSize: 9, color: cs.yellow }}>⚠ Perlu cek manual</div>}
                        {s.status === "DISMISSED" && <div style={{ fontSize: 9, color: cs.yellow }}>⚠ Pernah diabaikan · cek ulang</div>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {filtered.length > visibleLimit && <button onClick={() => setVisibleLimit(n => n + 60)}
              style={{ marginTop: 8, padding: "7px 10px", color: cs.accent, background: cs.card, border: "1px solid " + cs.border, borderRadius: 8, cursor: "pointer" }}>
              Tampilkan lebih banyak ({filtered.length - visibleLimit} tersisa)
            </button>}
            {selSugg && <a href={fotoSrc(selSugg.image_url)} target="_blank" rel="noreferrer" style={{ display: "inline-block", marginTop: 8, color: cs.accent, fontSize: 11 }}>Buka file terpilih ↗</a>}
            {needsManualReview && <div style={{ display: "block", marginTop: 8, color: cs.yellow, fontSize: 11 }}>
              {!samePhone(selSugg?.phone, inv.phone) && <div style={{ marginBottom: 6 }}>Nomor pengirim {selSugg?.phone || "—"} berbeda dari customer {inv.phone || "—"}. Pastikan pengirim finance membayar untuk {inv.customer}; nomor customer tidak akan diganti.</div>}
              Bukti ini perlu ditinjau manual{selSugg?.status === "DISMISSED" ? " karena pernah diabaikan" : ""}.
              {selSugg?.raw_message && <span style={{ display: "block", marginTop: 4 }}>{selSugg.raw_message}</span>}
            </div>}
            {selSugg && !alreadyPaid && Number(selSugg.amount) > 0 && Number(selSugg.amount) < remainingBalance && (
              <label style={{ display: "block", marginTop: 12, padding: 10, border: "1px solid " + cs.border, borderRadius: 8, color: cs.text, fontSize: 12 }}>
                <input type="checkbox" checked={partialProofMode} disabled={busy || allocationUncertain}
                  onChange={e => { setPartialProofMode(e.target.checked); setReviewAcknowledged(false); setAcceptWithholding(false); }} /> Catat bukti ini sebagai DP / cicilan {fmt(Number(selSugg.amount))}
                <span style={{ display: "block", color: cs.muted, marginTop: 4 }}>Sisa setelah DP: {fmt(remainingBalance - Number(selSugg.amount))}. Bukti berikutnya dapat dilampirkan saat pelunasan; invoice tetap belum lunas.</span>
              </label>
            )}
            {useWaAllocation && allocationNeedsReview && <label style={{ display: "block", color: cs.yellow, fontSize: 11, marginTop: 8 }}>Jelaskan hasil pemeriksaan bukti dan pengirim (minimal 10 karakter)
              <textarea value={reviewReason} disabled={busy || allocationUncertain} onChange={e => setReviewReason(e.target.value)} style={{ display: "block", width: "100%", marginTop: 4 }} />
            </label>}
            {useWaAllocation && !allocationAllowed && <div role="alert" style={{ color: cs.yellow, fontSize: 11, marginTop: 8 }}>Periksa status bukti, nominal, saldo, nomor, dan keterangan pengirim.</div>}
            {hasEarlierWaProof && selSugg && Number(selSugg.amount) === remainingBalance && <div style={{ color: cs.accent, fontSize: 11, marginTop: 8 }}>Bukti sebelumnya tetap tersimpan di Riwayat Bayar. Bukti ini akan melunasi sisa {fmt(remainingBalance)}.</div>}
            {hasEarlierWaProof && selSugg && !useWaAllocation && <div role="alert" style={{ color: cs.yellow, fontSize: 11, marginTop: 8 }}>Bukti ini berbeda dari sisa tagihan. Pilih DP / cicilan jika nominalnya lebih kecil, atau periksa alokasi pembayaran sebelum melunasi.</div>}
            {allocationUncertain && <div role="alert" style={{ color: cs.yellow, fontSize: 11, marginTop: 8 }}>Hasil pencatatan belum pasti. Tutup modal dan periksa Riwayat Bayar sebelum mencoba lagi.</div>}
            {hasExcessTransfer && <PaymentCombinedTransferReview invoice={inv} suggestion={selSugg}
              accepted={acceptWithholding} onAccepted={setAcceptWithholding} note={withholdingNote} onNote={setWithholdingNote}
              paidAt={transferDate} onPaidAt={setTransferDate} disabled={busy} fmt={fmt} />}
            {hasAmountDifference && !hasExcessTransfer && !partialProofMode && <PaymentWithholdingReview invoice={inv} suggestion={selSugg}
              accepted={acceptWithholding} onAccepted={setAcceptWithholding} note={withholdingNote} onNote={setWithholdingNote}
              paidAt={transferDate} onPaidAt={setTransferDate} disabled={busy} fmt={fmt} />}
          </div>
        )}

        {tab === "url" && (
          <div>
            <div style={{ fontSize: 11, color: cs.muted, marginBottom: 6 }}>Tempel link gambar bukti (mis. URL dari WA monitor / hosting lain).</div>
            <input value={urlInput} onChange={e => { setUrlInput(e.target.value); setReviewAcknowledged(false); }} placeholder="https://…"
              style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 8, padding: "9px 12px", color: cs.text, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
            {urlInput.trim() && <img src={fotoSrc(urlInput.trim())} alt="" style={{ marginTop: 8, maxWidth: "100%", maxHeight: 180, borderRadius: 8, border: "1px solid " + cs.border }} onError={e => { e.currentTarget.style.display = "none"; }} />}
          </div>
        )}

        {tab === "upload" && (
          <div>
            <div style={{ fontSize: 11, color: cs.muted, marginBottom: 6 }}>Upload screenshot bukti (mis. bukti via email).</div>
            <label style={{ display: "inline-block", background: cs.accent + "18", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
              {uploading ? "⏳ Mengupload…" : "📤 Pilih File"}
              <input type="file" accept="image/*" onChange={handleUpload} disabled={uploading} style={{ display: "none" }} />
            </label>
            {uploadedUrl && <img src={fotoSrc(uploadedUrl)} alt="" style={{ marginTop: 8, maxWidth: "100%", maxHeight: 180, borderRadius: 8, border: "1px solid " + cs.green }} />}
          </div>
        )}

        {useManualFollowup && <div style={{ color: cs.yellow, marginTop: 10, fontSize: 11 }}>Periksa bukti pelunasan sebesar {fmt(remainingBalance)}. Bukti DP sebelumnya tetap disimpan di Riwayat Bayar.</div>}
        {chosenUrl && <label style={{ display: "block", marginTop: 12, color: cs.yellow, fontSize: 11 }}>
          <input type="checkbox" checked={reviewAcknowledged} disabled={busy} onChange={e => setReviewAcknowledged(e.target.checked)} /> Saya sudah membuka bukti dan memeriksa pengirim, nominal, dan invoice {inv.id}{useWaAllocation && selSugg && !samePhone(selSugg.phone, inv.phone) ? `, serta memastikan pengirim membayar untuk ${inv.customer}` : ""} sebelum {alreadyPaid ? "melampirkan" : partialProofMode ? "mencatat DP / cicilan" : "menandai lunas"}.
        </label>}
        <div style={{ display: "flex", gap: 8, marginTop: 16 }}>
          <button disabled={busy} onClick={closeModal} style={{ flex: 1, background: cs.card, border: "1px solid " + cs.border, color: cs.muted, padding: "11px", borderRadius: 10, cursor: "pointer", fontWeight: 600 }}>Batal</button>
          <button onClick={confirm} disabled={!canConfirm}
            style={{ flex: 2, background: canConfirm ? cs.green : cs.surface, border: "none", color: canConfirm ? "#fff" : cs.muted, padding: "11px", borderRadius: 10, cursor: canConfirm ? "pointer" : "not-allowed", fontWeight: 800, fontSize: 13 }}>
            {busy ? "Proses…" : alreadyPaid ? "✅ Simpan Bukti" : partialProofMode ? "✅ Catat Bukti DP / Cicilan" : useManualFollowup ? "✅ Catat Bukti Pelunasan" : hasEarlierWaProof && useWaAllocation ? "✅ Catat Bukti Pelunasan" : hasExcessTransfer ? `✅ Alokasikan ${fmt(combinedReview.remaining)} & Lunas` : hasAmountDifference ? "✅ Catat Transfer + Potongan & Lunas" : "✅ Simpan Bukti & Tandai Lunas"}
          </button>
        </div>
      </div>
    </div>
  );
}

function InvoiceView({ invoiceFilterMemo, invoicesData, invoicesDataMerged, setInvoicesData, invoicePage, setInvoicePage, invoiceFilter, setInvoiceFilter, searchInvoice, invoiceDateFrom, setInvoiceDateFrom, invoiceDateTo, setInvoiceDateTo, setSearchInvoice, setSelectedInvoice, setModalPDF, setEditInvoiceData, setEditInvoiceForm, setEditJasaItems, setEditInvoiceItems, setModalEditInvoice, ordersData, setOrdersData, setActiveMenu, setAuditModal, invoiceReminderWA, mergedInvoiceWA, createConsolidatedInvoice, previewMergedInvoicePDF, approveInvoice, approveSaveOnly, markPaid, markInvoicePaid, revertInvoicePaid, updateOrderStatus, deleteInvoice, updateInvoice, getLocalDate, parseMD, jasaSvcNames, downloadRekapHarian, INV_PAGE_SIZE, laporanReports, uploadServiceReportPDFForWA, sendDocumentWA, sendWAFn, apiHeaders, setGroupPaymentCtx, paymentSuggestions, setPaymentSuggestions, paymentInbox, fotoSrc, customersData, priceListData, quotationsData, setQuotationsData, uploadQuotationPDFFn, appSettings, searchLoading }) {
  // Fase 1: primitif global dari AppContext.
  const { currentUser, isMobile, showConfirm, showNotif, addAgentLog, auditUserName, fmt, supabase, TODAY } = useAppContext();
const { filteredInv, garansiAktif, garansiKritis, unpaidCnt } = invoiceFilterMemo;
const todayDateStr = getLocalDate();

// ── Export rekap Invoice / AR (CSV) — ikut filter aktif; filteredInv sudah dari data
// merged (termasuk piutang lama di luar cap 300), jadi rekap AR lengkap. ──
const exportInvoiceCsv = () => {
  const list = filteredInv || [];
  if (list.length === 0) { showNotif("Tidak ada invoice untuk diekspor."); return; }
  const headers = ["No Invoice", "Tanggal", "Customer", "No HP", "Layanan", "Teknisi", "Status", "Total", "Terbayar (kas + potongan)", "Sisa (Outstanding)", "Umur (hari)", "Garansi s/d", "Job ID", "Kas Diterima", "Potongan PPh Estimasi (nonkas)"];
  const rows = list.map(i => {
    const paid = i.status === "PAID" ? Number(i.total || 0) : i.status === "PARTIAL_PAID" ? Number(i.paid_amount || 0) : 0;
    const sisa = Math.max(0, Number(i.total || 0) - paid);
    const isOutstanding = ["UNPAID", "OVERDUE", "PARTIAL_PAID"].includes(i.status);
    const baseDate = (i.sent || i.created_at || "").slice(0, 10);
    const umur = isOutstanding && baseDate
      ? Math.max(0, Math.floor((Date.now() - new Date(baseDate + "T00:00:00").getTime()) / 86400000))
      : "";
    return [
      i.id || "", (i.created_at || "").slice(0, 10), i.customer || "", i.phone || "", i.service || "", i.teknisi || "",
      i.status || "", Number(i.total || 0), paid, sisa, umur, (i.garansi_expires || "").slice(0, 10), i.job_id || "", invoiceCashReceived(i), Number(i.withheld_amount || 0),
    ];
  });
  downloadCsv(headers, rows, `rekap-invoice_${TODAY}.csv`);
  showNotif(`✅ CSV ${list.length} invoice diunduh`);
};
// Bandingkan total invoice vs penawaran yang ter-link (warning bila selisih > 10%).
// quotationsData lazy-load (kosong di view Invoice) → ambil total penawaran on-demand.
const QUO_DIFF_PCT = 0.10;
const [quoTotals, setQuoTotals] = useState({});
useEffect(() => {
  if (!supabase) return;
  const ids = [...new Set((filteredInv || []).map(i => i.quotation_id).filter(Boolean))].filter(id => !(id in quoTotals));
  if (!ids.length) return;
  supabase.from("quotations").select("id,total").in("id", ids).then(({ data }) => {
    if (data && data.length) setQuoTotals(prev => { const n = { ...prev }; data.forEach(q => { n[q.id] = Number(q.total) || 0; }); return n; });
  });
}, [filteredInv, supabase]); // eslint-disable-line react-hooks/exhaustive-deps
const quoCompare = (inv) => {
  if (!inv?.quotation_id) return null;
  let quoTotal = quoTotals[inv.quotation_id];
  if (quoTotal == null) { const q = (quotationsData || []).find(x => x.id === inv.quotation_id); quoTotal = Number(q?.total) || 0; }
  if (!quoTotal) return null;
  const invTotal = Number(inv.total) || 0;
  const diff = invTotal - quoTotal;
  return { quoTotal, invTotal, diff, pct: diff / quoTotal, over: Math.abs(diff / quoTotal) > QUO_DIFF_PCT };
};
const [scanningBukti, setScanningBukti] = useState(false);
const [confirmingCash, setConfirmingCash] = useState(false);
const [confirmingNoProof, setConfirmingNoProof] = useState(false);
const [showAcUnitModal, setShowAcUnitModal] = useState(false);

// Invoice pada tab ini SUDAH PAID; aksi berikut hanya mengesahkan alasan tidak
// adanya bukti. Semua target diproses atomik agar klik ganda / race tidak membuat
// sebagian invoice hilang dari daftar tanpa jejak.
const acknowledgeWithoutProof = async (mode, targets) => {
  if (!targets.length || confirmingCash || confirmingNoProof) return;
  const isCash = mode === "cash";
  const title = isCash ? "Konfirmasi Pembayaran Cash" : "Lunas Tanpa Bukti";
  const ok = await showConfirm({
    title,
    message: `${targets.length} invoice PAID akan dikeluarkan dari daftar Tanpa Bukti.\n\n${isCash
      ? "Metode pembayaran dicatat sebagai CASH."
      : "Tidak ada file bukti yang dibuat; keputusan manual ini tetap tercatat untuk audit."}\nTidak ada WA yang dikirim.`,
    confirmText: isCash ? "Ya, Konfirmasi Cash" : "Ya, Lunas Tanpa Bukti",
  });
  if (!ok) return;

  const setBusy = isCash ? setConfirmingCash : setConfirmingNoProof;
  setBusy(true);
  try {
    const ids = targets.map(i => i.id);
    const mutationKey = `invoice-${mode}:${globalThis.crypto?.randomUUID?.() || Date.now()}`;
    const { data, error } = await acknowledgePaidInvoicesWithoutProofAtomic(
      supabase, ids, mode, currentUser?.name, mutationKey,
    );
    if (error) throw error;
    const auditNote = isCash
      ? `Pembayaran cash dikonfirmasi oleh ${currentUser?.name || currentUser?.role || "User"}`
      : `Lunas tanpa bukti dikonfirmasi oleh ${currentUser?.name || currentUser?.role || "User"}`;
    setInvoicesData(prev => prev.map(i => ids.includes(i.id) ? {
      ...i,
      payment_proof_url: "verified-no-proof",
      paid_method: isCash ? "cash" : (i.paid_method || "manual_no_proof"),
      notes: [i.notes, auditNote].filter(Boolean).join("\n"),
    } : i));
    addAgentLog(
      isCash ? "FINANCE_CONFIRM_CASH" : "CONFIRM_PAID_NO_PROOF",
      `${data?.updated_count || ids.length} invoice ${isCash ? "cash" : "lunas tanpa bukti"}: ${ids.slice(0, 3).join(", ")}${ids.length > 3 ? "..." : ""}`,
      "SUCCESS",
    );
    showNotif(`✅ ${data?.updated_count || ids.length} invoice dikonfirmasi ${isCash ? "sebagai cash" : "lunas tanpa bukti"}`);
  } catch (error) {
    showNotif("❌ Verifikasi dibatalkan: " + (error?.message || "gagal menyimpan ke database"));
  } finally {
    setBusy(false);
  }
};

// ── Multi-payment panel ──
const [payPanelInvId, setPayPanelInvId] = useState(null); // invoice.id yang panel terbuka
const [payHistory, setPayHistory]       = useState([]);   // invoice_payments rows
const [payProofs, setPayProofs]         = useState([]);
const [payProofError, setPayProofError] = useState("");
const [payLoading, setPayLoading]       = useState(false);
const [payForm, setPayForm]             = useState({ amount: "", method: "transfer", notes: "", paid_at: "" });
const [paySaving, setPaySaving]         = useState(false);
const paySavingNow = useRef(false);
const paymentRequests = useRef(new Map()); // invoice.id → isi request tetap sampai hasil pasti

const openPayPanel = async (inv) => {
  setPayPanelInvId(inv.id);
  setPayForm({ amount: "", method: "transfer", notes: "", paid_at: getLocalDate() });
  setPayProofs([]);
  setPayProofError("");
  setPayLoading(true);
  try {
    const { data, error } = await supabase.from("invoice_payments")
      .select("id,amount,withheld_amount,withholding_detail,combined_transfer_detail,method,notes,paid_at,recorded_by_name,created_at")
      .eq("invoice_id", inv.id)
      .order("paid_at", { ascending: true });
    if (error) throw error;
    setPayHistory(data || []);
    if (["Owner", "Admin"].includes(currentUser?.role)) {
      const proofs = [];
      for (let from = 0; ; from += 200) {
        const { data: rows, error: proofError } = await supabase.from("payment_suggestions")
          .select("id,amount,image_url,transfer_date,created_at,sender_name")
          .eq("invoice_id", inv.id).eq("status", "CONFIRMED").eq("validation_status", "LINKED")
          .not("image_url", "is", null)
          .order("created_at", { ascending: true }).range(from, from + 199);
        if (proofError) { setPayProofError("Bukti WA belum dapat dimuat: " + proofError.message); break; }
        proofs.push(...(rows || []));
        if ((rows || []).length < 200) break;
      }
      const { data: manualProofs, error: manualProofError } = await supabase.from("invoice_manual_proof_receipts")
        .select("id,amount,proof_url,created_at").eq("invoice_id", inv.id).order("created_at", { ascending: true });
      if (manualProofError && manualProofError.code !== "42P01" && manualProofError.code !== "PGRST205") {
        setPayProofError("Bukti manual belum dapat dimuat: " + manualProofError.message);
      }
      proofs.push(...(manualProofs || []).map(row => ({ ...row, image_url: row.proof_url, sender_name: "Manual" })));
      setPayProofs(proofs);
    }
  } catch (err) {
    showNotif("⚠️ Gagal muat riwayat bayar: " + err.message);
    setPayPanelInvId(null);
  } finally {
    setPayLoading(false);
  }
};

const savePayment = async (inv) => {
  if (paySavingNow.current) return;
  const amt = Number(payForm.amount);
  if (!amt || amt <= 0) { showNotif("⚠️ Jumlah tidak valid"); return; }
  if (amt >= groupInvoiceBalance(inv) && !await showConfirm({
    icon: "💰", title: "Tinjau pembayaran hingga LUNAS",
    message: `Invoice ${inv.id} · ${inv.customer}\nSisa tagihan ${fmt(groupInvoiceBalance(inv))}\nAkan dicatat ${fmt(amt)} via ${payForm.method} pada ${payForm.paid_at || getLocalDate()}.\n\nPeriksa riwayat bayar dan bukti terlebih dahulu. Lanjutkan?`,
    confirmText: "Ya, Catat & Lunas",
  })) return;
  const request = {
    p_invoice_id: inv.id,
    p_amount: amt,
    p_method: payForm.method,
    p_notes: payForm.notes?.trim() || null,
    p_paid_at: payForm.paid_at || getLocalDate(),
    p_actor_name: currentUser?.name || null,
  };
  const prior = paymentRequests.current.get(inv.id);
  if (prior && JSON.stringify({ ...prior, p_payment_id: null }) !== JSON.stringify({ ...request, p_payment_id: null })) {
    showNotif("⚠️ Hasil pembayaran sebelumnya belum pasti. Kembalikan isian semula dan coba lagi, atau periksa riwayat pembayaran dahulu.");
    return;
  }
  paySavingNow.current = true;
  setPaySaving(true);
  const payload = prior || { ...request, p_payment_id: crypto.randomUUID() };
  paymentRequests.current.set(inv.id, payload);
  try {
    const { data: result, error } = await supabase.rpc("record_invoice_partial_payment_atomic", payload);
    if (error) throw error;
    const savedInvoice = result?.invoice;
    if (!savedInvoice) throw new Error("RPC tidak mengembalikan invoice; periksa pembayaran sebelum mengulang.");
    paymentRequests.current.delete(inv.id);
    setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...savedInvoice } : i));
    // Refresh history
    const { data } = await supabase.from("invoice_payments")
      .select("id,amount,withheld_amount,withholding_detail,combined_transfer_detail,method,notes,paid_at,recorded_by_name,created_at")
      .eq("invoice_id", inv.id).order("paid_at", { ascending: true });
    setPayHistory(data || []);
    setPayForm({ amount: "", method: "transfer", notes: "", paid_at: getLocalDate() });
    showNotif(`✅ Pembayaran ${fmt(amt)} tercatat — ${Number(savedInvoice.remaining_amount) > 0 ? "sisa " + fmt(savedInvoice.remaining_amount) : "LUNAS"}`);
    if (savedInvoice.status === "PAID") setPayPanelInvId(null);
  } catch (err) {
    showNotif("❌ Gagal simpan: " + err.message + ". Jika koneksi terputus, jangan ubah isian sebelum mencoba lagi.", "error");
  } finally {
    paySavingNow.current = false;
    setPaySaving(false);
  }
};
// ── Mode Gabung Invoice (2 stage: picker → select) ──
// Stage "picker"  : tampilkan modal list customer yang punya >=2 invoice
// Stage "select"  : setelah customer dipilih, filter invoice ke customer itu saja, user centang max 5
const MERGE_MAX = 5;
const [mergeStage, setMergeStage]     = useState(null); // null | "picker" | "select"
const [mergePhone, setMergePhone]     = useState(null); // phone customer yang dipilih
const [multiMoreOpen, setMultiMoreOpen] = useState(false); // dropdown "lainnya" di banner Multi-Invoice
const [mergeSelectedIds, setMergeSelectedIds] = useState([]);
const [mergeSending, setMergeSending] = useState(false);
const [mergeApproving, setMergeApproving] = useState(false);
const [mergePreviewing, setMergePreviewing] = useState(false);
const [mergeConsolidating, setMergeConsolidating] = useState(false);
const mergeActionRef = useRef(false);
// Snapshot invoice list yang terakhir gagal kirim — agar bisa di-retry tanpa hilang state UI
const [lastFailedMerge, setLastFailedMerge] = useState(null); // { invList, customer, phone, ts }

// Modal "Lampirkan Bukti" — invoice yang sedang dilampiri bukti bayar manual
const [attachProofInv, setAttachProofInv] = useState(null);
const [settleReviewInv, setSettleReviewInv] = useState(null);

const mergeMode = mergeStage === "select"; // backward-compat untuk card render

const toggleMergeId = (id) => {
  setMergeSelectedIds(prev => {
    if (prev.includes(id)) return prev.filter(x => x !== id);
    if (prev.length >= MERGE_MAX) {
      showNotif(`⚠️ Maksimal ${MERGE_MAX} invoice per gabungan`);
      return prev;
    }
    return [...prev, id];
  });
};
const clearMergeSelection = () => { setMergeSelectedIds([]); };
const exitMergeMode = () => { setMergeStage(null); setMergePhone(null); setMergeSelectedIds([]); };

// Invoice yang terpilih (selalu sub-set dari customer yang dipilih)
const mergeSelectedInvs = useMemo(
  () => mergeSelectedIds.map(id => invoicesData.find(i => i.id === id)).filter(Boolean),
  [mergeSelectedIds, invoicesData]
);

// True jika semua invoice yang dipilih sudah di-approve (tidak perlu approve lagi)
const allMergeAlreadyApproved = mergeSelectedInvs.length >= 2 &&
  mergeSelectedInvs.every(i => i.status !== "PENDING_APPROVAL" && i.status !== "PENDING" && i.status);

// Preview PDF gabungan tanpa kirim — buka di tab baru
const handlePreviewMerged = async () => {
  if (mergeSelectedInvs.length < 2) { showNotif("⚠️ Pilih minimal 2 invoice"); return; }
  if (typeof previewMergedInvoicePDF !== "function") { showNotif("⚠️ Preview belum tersedia"); return; }
  setMergePreviewing(true);
  await previewMergedInvoicePDF(mergeSelectedInvs);
  setMergePreviewing(false);
};

const handleSendMerged = async (retryInvList = null) => {
  const invs = retryInvList || mergeSelectedInvs;
  if (invs.length < 2) { showNotif("⚠️ Pilih minimal 2 invoice"); return; }
  if (typeof mergedInvoiceWA !== "function") { showNotif("⚠️ Fitur belum tersedia"); return; }
  const customer = invs[0].customer || "customer";
  const isRetry = !!retryInvList;
  if (!isRetry) {
    const ok = await showConfirm({
      title: "Gabung & Kirim Invoice",
      message: `Kirim ${invs.length} invoice digabung jadi 1 PDF ke ${customer} (${formatPhone(invs[0].phone)})?\n\nInvoice yang dipilih:\n${invs.map(i => `• ${i.id} — ${fmt(i.total)}`).join("\n")}`,
    });
    if (!ok) return;
  }
  setMergeSending(true);
  const res = await mergedInvoiceWA(invs);
  setMergeSending(false);
  if (res.ok) {
    setLastFailedMerge(null);
    exitMergeMode();
  } else if (res.error === "send_failed" && res.retryContext) {
    // Simpan untuk retry — panel retry akan muncul
    setLastFailedMerge({
      invList: res.retryContext.invList,
      customer,
      phone: invs[0].phone,
      ts: new Date(),
    });
  }
};

// Approve semua invoice yang dipilih ke UNPAID tanpa kirim WA
const handleApproveMerged = async () => {
  const invs = mergeSelectedInvs;
  if (invs.length < 2) { showNotif("⚠️ Pilih minimal 2 invoice"); return; }
  // Hanya approve yang masih PENDING_APPROVAL (belum UNPAID)
  const toApprove = invs.filter(i => i.status === "PENDING_APPROVAL" || i.status === "PENDING" || !i.status);
  if (toApprove.length === 0) { showNotif("ℹ️ Semua sudah di-approve. Langsung klik Gabung & Kirim."); return; }
  const customer = invs[0].customer || "customer";
  const ok = await showConfirm({
    title: "Approve & Simpan Invoice",
    message: `Approve ${toApprove.length} invoice untuk ${customer} tanpa kirim WA?\n\n${toApprove.map(i => `• ${i.id} — ${fmt(i.total)}`).join("\n")}\n\nInvoice akan berstatus UNPAID. WA bisa dikirim terpisah.`,
    confirmText: "Ya, Approve",
  });
  if (!ok) return;
  setMergeApproving(true);
  let successCount = 0;
  for (const inv of toApprove) {
    try {
      const ok = await approveSaveOnly(inv);
      if (ok) successCount++;
    } catch (e) {
      console.warn("[handleApproveMerged] gagal approve", inv.id, e.message);
    }
  }
  setMergeApproving(false);
  showNotif(successCount === toApprove.length
    ? `✅ ${successCount} invoice di-approve — belum dikirim ke customer`
    : `⚠️ ${successCount}/${toApprove.length} invoice di-approve — sisanya gagal (cek notif error di atas)`);
  exitMergeMode();
};

// Buat 1 invoice baru di DB gabungan dari semua invoice yang dipilih
const handleConsolidateInvoice = async () => {
  if (mergeActionRef.current) return;
  const invs = mergeSelectedInvs;
  if (invs.length < 2) { showNotif("⚠️ Pilih minimal 2 invoice"); return; }
  const customer = invs[0].customer || "customer";
  const total = invs.reduce((s, i) => s + (Number(i.total) || 0), 0);
  const ok = await showConfirm({
    title: "Gabungkan Jadi 1 Invoice Baru",
    message: `Gabungkan ${invs.length} invoice untuk ${customer} menjadi 1 invoice baru?\n\n${invs.map(i => `• ${i.id} — ${fmt(i.total)}`).join("\n")}\n\nTotal: ${fmt(total)}\n\n⚠️ Invoice asli akan di-CANCELLED dan diganti invoice gabungan baru.`,
    confirmText: "Ya, Gabungkan",
  });
  if (!ok) return;
  if (mergeActionRef.current) return;
  mergeActionRef.current = true;
  setMergeConsolidating(true);
  try {
    const res = await createConsolidatedInvoice(invs);
    if (res?.ok) { exitMergeMode(); await loadPendingPayments(); }
  } catch (error) { showNotif("❌ Konsolidasi belum dapat dipastikan: " + error.message + ". Muat ulang untuk memeriksa hasil."); }
  finally { mergeActionRef.current = false; setMergeConsolidating(false); }
};

const handleRetryFailed = async () => {
  if (!lastFailedMerge) return;
  // Ambil snapshot terbaru dari invoicesData — jangan pakai snapshot lama
  // (status invoice mungkin sudah berubah sejak gagal kirim)
  const freshInvs = lastFailedMerge.invList
    .map(old => invoicesData.find(i => i.id === old.id))
    .filter(Boolean);
  if (freshInvs.length < 2) {
    showNotif("⚠️ Beberapa invoice sudah dihapus — tidak bisa retry");
    dismissRetry();
    return;
  }
  await handleSendMerged(freshInvs);
};
const dismissRetry = () => setLastFailedMerge(null);

const [invoiceSubTab, setInvoiceSubTab] = useState("invoice"); // "invoice" | "quotation" | "voucher" | "pending_ai"
const pendingProofListRef = useRef(null);

// Pending AI: semua saran pembayaran yang menunggu validasi, termasuk foto
// WA yang sudah punya kandidat invoice dan entri lama tanpa media_job_id.
const pendingPayments = useMemo(() => (paymentSuggestions || []).filter(row => row.status === "PENDING" && row.validation_status === "PENDING" && isPaymentInboxSuggestion(row)), [paymentSuggestions]);
const [dismissedPayments, setDismissedPayments] = useState([]);
const pendingPaymentCount = pendingPayments.length;
const [loadingPendingPayments, setLoadingPendingPayments] = useState(false);
const [recoveringMedia, setRecoveringMedia] = useState(false);
const [recoveryNotice, setRecoveryNotice] = useState("");
const [mediaHealthRefreshKey, setMediaHealthRefreshKey] = useState(0);
const [pendingSelectedInvoice, setPendingSelectedInvoice] = useState({}); // { suggestion_id: invoice_id }
const [pendingPaymentBusy, setPendingPaymentBusy] = useState(null);
const [manualPickerOpen, setManualPickerOpen] = useState({}); // { suggestion_id: bool }
const [manualPickerSearch, setManualPickerSearch] = useState({}); // { suggestion_id: search_string }
const [showArchivedPayments, setShowArchivedPayments] = useState(false);
const [archivedPayments, setArchivedPayments] = useState([]);
const [archivedLoading, setArchivedLoading] = useState(false);
const [archiveBusyId, setArchiveBusyId] = useState(null);
const loadArchivedPayments = async () => {
  setArchivedLoading(true);
  try {
    const rows = [];
    for (let from = 0; ; from += 200) {
      const { data, error } = await supabase.from("payment_suggestion_archives")
        .select("id,suggestion_id,archive_r2_key,archived_at,payment_suggestions(phone,sender_name,amount,bank,transfer_date)")
        .is("restored_at", null).order("archived_at", { ascending: false })
        .range(from, from + 199);
      if (error) throw error;
      rows.push(...(data || []));
      if ((data || []).length < 200) break;
    }
    setArchivedPayments(rows);
  } catch (error) {
    showNotif?.("Gagal memuat arsip bukti: " + error.message, "error");
  } finally { setArchivedLoading(false); }
};
const restoreArchivedPayment = async (archive) => {
  if (archiveBusyId) return;
  if (!await showConfirm({ title: "Pulihkan bukti WA",
    message: "Kembalikan bukti ini ke Pending AI untuk ditinjau ulang? Pemulihan tidak melunasi invoice." })) return;
  setArchiveBusyId(archive.id);
  try {
    const { error } = await supabase.rpc("restore_payment_suggestion_244", { p_archive_id: archive.id });
    if (error) throw error;
    await Promise.all([loadPendingPayments(), loadArchivedPayments()]);
    showNotif?.("Bukti kembali ke Pending AI. Periksa invoice sebelum menandai lunas.", "success");
  } catch (error) {
    showNotif?.("Pemulihan bukti gagal: " + error.message, "error");
  } finally { setArchiveBusyId(null); }
};
const loadPendingPayments = async ({ refreshInbox = true } = {}) => {
  if (!supabase) return;
  setLoadingPendingPayments(true);
  try {
    if (refreshInbox) {
      const snapshot = paymentInbox?.enabled ? await paymentInbox.refresh() : await fetchPendingPaymentSuggestions(supabase);
      if (!snapshot) throw new Error("Pembaruan bukti WA gagal; data terakhir dipertahankan");
      setPaymentSuggestions?.(snapshot);
    }
    const dismissedRows = [];
    const recent = new Date(Date.now() - 14 * 86400000).toISOString();
    for (let from = 0; ; from += 200) {
      const { data, error } = await supabase.from("payment_suggestions")
        .select("id, phone, sender_name, amount, image_url, invoice_id, status, validation_status, created_at")
        .eq("status", "DISMISSED").eq("validation_status", "PENDING")
        .not("invoice_id", "is", null).not("image_url", "is", null)
        .gte("created_at", recent).order("created_at", { ascending: false })
        .range(from, from + 199);
      if (error) throw error;
      dismissedRows.push(...(data || []));
      if ((data || []).length < 200) break;
    }
    setDismissedPayments(dismissedRows);
  } catch (e) {
    showNotif?.("Gagal load Pending AI: " + e.message, "error");
  } finally {
    setLoadingPendingPayments(false);
  }
};
const recoverPaymentMedia = async () => {
  if (recoveringMedia) return;
  setRecoveringMedia(true);
  setRecoveryNotice("");
  try {
    const response = await fetch("/api/payment-media-recover", {
      method: "POST", headers: { ...(await apiHeaders()), "Content-Type": "application/json" }, body: "{}",
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Pemulihan bukti WA gagal");
    const notice = result.queued > 0
      ? `${result.queued} dari ${result.eligible} unduhan sementara diantrekan bertahap. ${result.remaining} masih dapat dicoba nanti. Saran muncul setelah file berhasil disimpan dan AI mengenali bukti pembayaran.`
      : result.cooldown_until
        ? `Pemulihan sebelumnya masih berjalan. ${result.eligible} job layak dicoba setelah ${new Date(result.cooldown_until).toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })} WIB.`
        : "Tidak ada unduhan sementara yang dapat dicoba. Periksa rincian media; untuk URL 404 atau file rusak, lampirkan file asli pada invoice.";
    setRecoveryNotice(notice);
    await loadPendingPayments();
    setMediaHealthRefreshKey(key => key + 1);
  } catch (error) {
    setRecoveryNotice(`Pemulihan belum dapat dipastikan: ${error.message}. Perbarui status sebelum mencoba lagi.`);
  } finally { setRecoveringMedia(false); }
};
// Load once when Invoice opens so older pending WA proofs are visible on UNPAID
// cards. A manual refresh is available; no additional background polling.
useEffect(() => {
  if (supabase && ["Owner", "Admin"].includes(currentUser?.role) && (invoiceSubTab === "invoice" || invoiceSubTab === "pending_ai")) {
    loadPendingPayments({ refreshInbox: false });
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
}, [supabase, invoiceSubTab, currentUser?.role]);

// Cari kandidat invoice berdasarkan amount + phone match
const findInvoiceCandidates = (sug) => {
  const target = Number(sug.amount) || 0;
  const phone = (sug.phone || "").replace(/\D/g, "");
  const unpaid = (invoicesDataMerged || invoicesData || []).filter(i => {
    if (!INVOICE_UNPAID_STATUSES.includes(i.status)) return false;
    if (sug.invoice_id && i.id === sug.invoice_id) return true;
    if (!target) {
      const cust = (customersData || []).find(c => c.id === i.customer_id) || {};
      const candidatePhone = String(i.phone || cust.phone || "").replace(/\D/g, "");
      return phone && candidatePhone.endsWith(phone.slice(-9));
    }
    const remaining = Number(i.total || 0) - Number(i.paid_amount || 0);
    const cust = (customersData || []).find(c => c.id === i.customer_id) || {};
    return remaining === target || paymentWithholdingReview(i, sug).eligible
      || (target > 0 && target < remaining && phone && samePhone(i.phone || cust.phone, phone));
  });
  // ranking: phone exact > nama partial > amount only
  const ranked = unpaid.map(i => {
    let score = sug.invoice_id === i.id ? 20 : 1;
    const cust = (customersData || []).find(c => c.id === i.customer_id) || {};
    if (Number(i.total || 0) - Number(i.paid_amount || 0) === target) score += 3;
    if (phone && samePhone(i.phone || cust.phone, phone)) score += 5;
    if (sug.sender_name && (cust.name || "").toLowerCase().includes(String(sug.sender_name).toLowerCase().split(" ")[0])) score += 2;
    return { inv: i, cust, score };
  }).sort((a, b) => b.score - a.score);
  return ranked.slice(0, 3);
};

const handleLinkPayment = (sug) => {
  const invId = pendingSelectedInvoice[sug.id];
  if (!invId) { showNotif?.("Pilih invoice dulu", "error"); return; }
  const selectedInv = (invoicesDataMerged || invoicesData || []).find(i => i.id === invId);
  if (!selectedInv) { showNotif?.("Invoice belum dimuat; perbarui daftar invoice dahulu", "error"); return; }
  setAttachProofInv({ ...selectedInv, initialSuggestionId: sug.id });
};
const handleRejectPayment = async (sug) => {
  showConfirm?.({
    title: "Tolak bukti TF ini?",
    message: "Entri akan ditandai REJECTED. Yakin?",
    onConfirm: async () => {
      setPendingPaymentBusy(sug.id);
      try {
        const { data: rejected, error: rejectErr } = await supabase.from("payment_suggestions")
          .update({ validation_status: "REJECTED", status: "DISMISSED" })
          .eq("id", sug.id).eq("status", "PENDING").select("id");
        if (rejectErr || !rejected?.length) throw rejectErr || new Error("saran pembayaran tidak lagi PENDING");
        if (sug.ai_extraction_id) {
          const { error: aiErr } = await supabase.from("ai_extractions")
            .update({ status: "rejected" }).eq("id", sug.ai_extraction_id);
          if (aiErr) showNotif?.("Saran ditolak, tetapi audit AI gagal diperbarui: " + aiErr.message);
        }
        showNotif?.("✕ Rejected", "info");
        setPaymentSuggestions?.(prev => prev.filter(x => x.id !== sug.id));
      } catch (e) {
        showNotif?.("Gagal: " + e.message, "error");
      } finally { setPendingPaymentBusy(null); }
    }
  });
};
const [voucherList, setVoucherList]     = useState([]);
const [voucherStats, setVoucherStats]   = useState(null);
const [voucherFilter, setVoucherFilter] = useState("active"); // "all" | "active" | "claimed" | "expired"
const [voucherSearch, setVoucherSearch] = useState("");
const [voucherLoading, setVoucherLoading] = useState(false);
const [voucherError, setVoucherError] = useState("");
const [voucherPage, setVoucherPage] = useState({offset:0,limit:50,total_filtered:0,has_more:false});
const voucherSequence = useRef(0);
const loadVouchers = async (filter = voucherFilter, search = voucherSearch, offset = 0) => {
  const sequence=++voucherSequence.current;
  setVoucherLoading(true);setVoucherError("");
  try {
    const params=new URLSearchParams({status:filter,search:search.trim(),offset:String(offset),limit:"50"});
    const r=await fetch("/api/admin-vouchers?"+params,{headers:await apiHeaders(),signal:AbortSignal.timeout(15000)});
    const d=await r.json();
    if(!r.ok || !Array.isArray(d.vouchers) || !d.stats) throw new Error(d.error||"Respons daftar voucher tidak valid");
    if(sequence!==voucherSequence.current) return;
    setVoucherList(d.vouchers);setVoucherStats(d.stats);
    setVoucherPage({offset:d.offset,limit:d.limit,total_filtered:d.total_filtered,has_more:d.has_more});
  } catch(error) { if(sequence===voucherSequence.current) setVoucherError(error.message||"Gagal memuat voucher. Coba lagi."); }
  finally { if(sequence===voucherSequence.current) setVoucherLoading(false); }
};
const [quoPDFData, setQuoPDFData] = useState(null); // quotation untuk preview PDF
const [quoLogoUrl, setQuoLogoUrl] = useState(null);  // logo AClean (data URL) untuk PDF quotation
useEffect(() => {
  let alive = true;
  fetch("/aclean-logo.png").then(r => r.ok ? r.blob() : null).then(blob => {
    if (!blob || !alive) return;
    const reader = new FileReader();
    reader.onload = () => { if (alive) setQuoLogoUrl(reader.result); };
    reader.readAsDataURL(blob);
  }).catch(() => {});
  return () => { alive = false; };
}, []);
const [addonModalInvId, setAddonModalInvId] = useState(null);
const [addonItems, setAddonItems] = useState([]);
const [existingAddons, setExistingAddons] = useState([]); // addon yg sudah tersimpan di DB
const [loadingAddons, setLoadingAddons] = useState(false);
const [savingAddon, setSavingAddon] = useState(false);
const addonModalInv = addonModalInvId ? invoicesData.find(i => i.id === addonModalInvId) || null : null;

// Material & jasa instalasi dari price list — filter Install + Material category
const addonPriceOptions = useMemo(() => {
  return (priceListData || [])
    .filter(p => p.is_active !== false)
    .map(p => ({ nama: p.type, satuan: p.unit || "Unit", harga: Number(p.price) || 0, service: p.service }))
    .sort((a, b) => a.service.localeCompare(b.service) || a.nama.localeCompare(b.nama));
}, [priceListData]);

// Recalculate invoice total dari invoice_items di DB — single source of truth
const recalcInvoiceFromItems = async (invoiceId) => {
  const { data: items } = await supabase
    .from("invoice_items").select("item_type,qty,unit_price,subtotal").eq("invoice_id", invoiceId);
  if (!items) return null;
  const sumUnit   = items.filter(i => i.item_type === "unit_ac").reduce((s, i) => s + (i.subtotal || i.qty * i.unit_price), 0);
  const sumPaket  = items.filter(i => ["paket","jasa"].includes(i.item_type)).reduce((s, i) => s + (i.subtotal || i.qty * i.unit_price), 0);
  const sumAddon  = items.filter(i => i.item_type === "addon").reduce((s, i) => s + (i.subtotal || i.qty * i.unit_price), 0);
  const inv = invoicesData.find(i => i.id === invoiceId);
  const discount   = inv?.discount || 0;
  const tradeIn    = inv?.trade_in_amount || 0;
  const paidAmount = Number(inv?.paid_amount) || 0;
  const newTotal     = sumUnit + sumPaket + sumAddon - discount - tradeIn;
  const newMaterial  = sumAddon;
  const newLabor     = sumPaket;
  const newRemaining = Math.max(0, newTotal - paidAmount);
  // Status logic:
  // - remaining = 0  → PAID
  // - remaining > 0 + paid_amount > 0  → PARTIAL_PAID (DP/cicilan)
  // - remaining > 0 + paid_amount = 0  → pertahankan status (UNPAID/OVERDUE/PENDING_APPROVAL)
  //   kecuali status lama PAID (artinya ada tambahan tagihan setelah lunas) → demote ke UNPAID
  let newStatus;
  if (newRemaining <= 0) {
    newStatus = "PAID";
  } else if (paidAmount > 0) {
    newStatus = "PARTIAL_PAID";
  } else if (inv?.status === "PAID") {
    newStatus = "UNPAID"; // ada tambahan tagihan setelah lunas
  } else {
    newStatus = inv?.status || "UNPAID";
  }
  const { error } = await supabase.from("invoices").update({
    total: newTotal, material: newMaterial, labor: newLabor,
    remaining_amount: newRemaining, status: newStatus,
    pdf_url: null, pdf_generated_at: null,
  }).eq("id", invoiceId);
  if (error) throw error;
  setInvoicesData(prev => prev.map(i => i.id === invoiceId
    ? { ...i, total: newTotal, material: newMaterial, labor: newLabor, remaining_amount: newRemaining, status: newStatus }
    : i));
  return { newTotal, newMaterial, newRemaining, newStatus };
};

const handleSaveAddon = async () => {
  if (!addonModalInv) return;
  const validItems = addonItems.filter(a => a.nama && a.qty > 0 && a.harga > 0);
  if (validItems.length === 0) { showNotif("⚠️ Isi minimal 1 item"); return; }
  setSavingAddon(true);
  try {
    // Merge item nama+harga sama dalam satu session
    const merged = [];
    validItems.forEach(a => {
      const ex = merged.find(m => m.nama === a.nama && m.harga === a.harga);
      if (ex) ex.qty += a.qty;
      else merged.push({ ...a });
    });
    // qty & unit_price di DB adalah INTEGER — round eksplisit
    const rows = merged.map(a => ({
      invoice_id: addonModalInv.id, item_type: "addon",
      description: a.nama,
      qty: Math.max(1, parseInt(a.qty, 10) || 1),
      unit_price: Math.max(0, parseInt(a.harga, 10) || 0),
    }));
    const { error: itemErr } = await supabase.from("invoice_items").insert(rows);
    if (itemErr) throw itemErr;

    await recalcInvoiceFromItems(addonModalInv.id);

    // Refresh existing addons list
    const { data } = await supabase.from("invoice_items").select("id,description,qty,unit_price,subtotal,item_type")
      .eq("invoice_id", addonModalInv.id).eq("item_type", "addon");
    setExistingAddons(data || []);
    setAddonItems([]);
    showNotif(`✅ ${merged.length} item material disimpan`);
  } catch (err) {
    showNotif("❌ Gagal simpan: " + (err.message || err));
  } finally {
    setSavingAddon(false);
  }
};

const handleDeleteAddon = async (item) => {
  if (!addonModalInv) return;
  try {
    const { error } = await supabase.from("invoice_items").delete().eq("id", item.id);
    if (error) throw error;
    setExistingAddons(prev => prev.filter(a => a.id !== item.id));
    await recalcInvoiceFromItems(addonModalInv.id);
    showNotif("🗑 Item dihapus");
  } catch (err) {
    showNotif("❌ Gagal hapus: " + (err.message || err));
  }
};

// Deteksi customer dengan multi-invoice unpaid untuk Group Payment
const multiInvoiceCustomers = useMemo(() => {
  // WAJIB pakai invoicesDataMerged (termasuk outstanding di luar window 300) — kalau
  // pakai invoicesData mentah, customer dengan unpaid LAMA (>window) hanya terlihat
  // sebagian → gagal ambang "2+" → hilang dari fitur gabung/group payment (bug Bu Doly).
  const src = invoicesDataMerged || invoicesData;
  const phoneMap = {};
  src.forEach(inv => {
    if (!inv.phone || !INVOICE_UNPAID_STATUSES.includes(inv.status)) return;
    if (!phoneMap[inv.phone]) phoneMap[inv.phone] = [];
    phoneMap[inv.phone].push(inv);
  });
  return Object.entries(phoneMap).filter(([, arr]) => arr.length > 1);
}, [invoicesDataMerged, invoicesData]);

// ── Customer dengan multi-invoice belum lunas, untuk fitur Mode Gabung kirim WA ──
// Pakai samePhone() agar 08xxx vs +62xxx dari customer yg sama ter-group jadi satu.
// Filter status sama dengan mergeFilteredInv supaya picker & stage-select konsisten.
const mergeCandidates = useMemo(() => {
  const groups = []; // [{ phone, customer, invoices: [...] }]
  // invoicesDataMerged: termasuk unpaid outstanding di luar window 300 (lihat multiInvoiceCustomers).
  (invoicesDataMerged || invoicesData).forEach(inv => {
    if (!inv.phone) return;
    if (!INVOICE_UNPAID_STATUSES.includes(inv.status)) return;
    const found = groups.find(g => samePhone(g.phone, inv.phone));
    if (found) found.invoices.push(inv);
    else groups.push({ phone: inv.phone, customer: inv.customer || "(tanpa nama)", invoices: [inv] });
  });
  return groups
    .filter(g => g.invoices.length >= 2)
    .map(g => ({
      ...g,
      invoices: [...g.invoices].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)),
      totalAll: g.invoices.reduce((s, i) => s + (Number(i.total) || 0), 0),
      sisaAll: g.invoices.reduce((s, i) => {
        if (i.status === "PAID") return s;
        const sisa = i.remaining_amount > 0 ? Number(i.remaining_amount) : Number(i.total) || 0;
        return s + sisa;
      }, 0),
    }))
    .sort((a, b) => b.invoices.length - a.invoices.length); // banyak dulu
}, [invoicesDataMerged, invoicesData]);
// Saat Mode Gabung "select" aktif, tampilkan HANYA invoice customer terpilih (semua, tanpa pagination)
// Filter status: hanya invoice yang masih punya tagihan (UNPAID/OVERDUE/PARTIAL_PAID) — sesuai intent fitur.
// Pakai merged agar unpaid lama (di luar window 300) ikut tampil & bisa digabung.
const mergeFilteredInv = useMemo(() => {
  if (mergeStage !== "select" || !mergePhone) return null;
  return (invoicesDataMerged || invoicesData)
    .filter(i => i.phone && samePhone(i.phone, mergePhone) && INVOICE_UNPAID_STATUSES.includes(i.status))
    .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
}, [mergeStage, mergePhone, invoicesDataMerged, invoicesData]);

const displayInv = mergeFilteredInv || filteredInv;
const totPgI = mergeFilteredInv ? 1 : (Math.ceil(filteredInv.length / INV_PAGE_SIZE) || 1);
const curPgI = Math.min(invoicePage, totPgI);
const pageInv = mergeFilteredInv ? mergeFilteredInv : filteredInv.slice((curPgI - 1) * INV_PAGE_SIZE, curPgI * INV_PAGE_SIZE);
return (
  <div style={{ display: "grid", gap: 14 }}>
    {/* Sub-tab: Invoice | Quotation | Voucher */}
    <div style={{ display: "flex", gap: 4, borderBottom: "1px solid " + cs.border, paddingBottom: 8 }}>
      {[
        { key: "invoice",   label: "🧾 Invoice" },
        ...(currentUser?.role !== "Finance" ? [{ key: "quotation", label: "📋 Quotation" }] : []),
        ...(["Owner","Admin"].includes(currentUser?.role) ? [{ key: "voucher", label: "🎁 Voucher" }] : []),
        ...(["Owner","Admin"].includes(currentUser?.role) ? [{ key: "pending_ai", label: "🤖 Pending AI" + (pendingPaymentCount ? ` (${pendingPaymentCount})` : "") }] : []),
      ].map(t => (
        <button key={t.key} onClick={() => {
          setInvoiceSubTab(t.key);
          if (t.key === "voucher") {setVoucherFilter("active");setVoucherSearch("");loadVouchers("active", "");}
        }}
          style={{ padding: "7px 18px", borderRadius: "8px 8px 0 0", border: "none", cursor: "pointer", fontSize: 13, fontWeight: invoiceSubTab === t.key ? 800 : 500,
            background: invoiceSubTab === t.key ? cs.accent + "22" : "transparent",
            color: invoiceSubTab === t.key ? cs.accent : cs.muted }}>
          {t.label}
        </button>
      ))}
    </div>

    {/* Quotation sub-view */}
    {invoiceSubTab === "quotation" && (
      <QuotationView
        quotationsData={quotationsData || []}
        setQuotationsData={setQuotationsData}
        customersData={customersData}
        showNotif={showNotif}
        showConfirm={showConfirm}
        currentUser={currentUser}
        supabase={supabase}
        getLocalDate={getLocalDate}
        fmt={fmt}
        priceListData={priceListData}
        invoicesData={invoicesData}
        setInvoicesData={setInvoicesData}
        ordersData={ordersData}
        setOrdersData={setOrdersData}
        sendWAFn={sendWAFn}
        onOpenPDF={(quo) => setQuoPDFData(quo)}
        uploadQuotationPDFFn={uploadQuotationPDFFn}
      />
    )}

    {/* Lampirkan Bukti Bayar manual */}
    {attachProofInv && (
      <AttachProofModal
        inv={attachProofInv}
        fotoSrc={fotoSrc} apiHeaders={apiHeaders} supabase={supabase}
        markPaid={markPaid} setInvoicesData={setInvoicesData} setOrdersData={setOrdersData} setPaymentSuggestions={setPaymentSuggestions}
        onSuggestionResolved={id => {
          setPaymentSuggestions?.(prev => prev.filter(row => row.id !== id));
          setDismissedPayments(prev => prev.filter(row => row.id !== id));
          loadPendingPayments();
        }}
        showNotif={showNotif} currentUser={currentUser} auditUserName={auditUserName} addAgentLog={addAgentLog} fmt={fmt}
        onClose={() => setAttachProofInv(null)}
      />
    )}

    {settleReviewInv && <InvoiceSettlementReview
      invoice={settleReviewInv} supabase={supabase} fmt={fmt} fotoSrc={fotoSrc} markPaid={markPaid} showNotif={showNotif}
      onChooseProof={fresh => { setSettleReviewInv(null); setAttachProofInv({ ...settleReviewInv, ...fresh }); }}
      onShowAudit={id => { setSettleReviewInv(null); setAuditModal({ tableName: "invoices", rowId: id }); }}
      onClose={() => setSettleReviewInv(null)}
    />}

    {/* Quotation PDF Preview Modal */}
    {quoPDFData && (
      <div style={{ position: "fixed", inset: 0, background: "#000d", zIndex: 450, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}
        onClick={() => setQuoPDFData(null)}>
        <div style={{ background: cs.surface, borderRadius: 16, padding: 16, width: "100%", maxWidth: 540 }} onClick={e => e.stopPropagation()}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>👁 Preview PDF — {quoPDFData.id}</div>
            <button onClick={() => setQuoPDFData(null)} style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
          </div>
          <BlobProvider document={<QuotationPDF quo={quoPDFData} appSettings={appSettings || {}} logoUrl={quoLogoUrl} />}>
            {({ url, loading, error }) => {
              if (loading) return <div style={{ textAlign: "center", padding: 24, color: cs.muted }}>Membuat PDF...</div>;
              if (error) return <div style={{ textAlign: "center", padding: 24, color: "#f87171" }}>Gagal buat PDF</div>;
              return (
                <div style={{ display: "flex", gap: 10 }}>
                  <a href={url} target="_blank" rel="noreferrer"
                    style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: cs.accent, color: "#fff", fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>
                    🔗 Buka PDF
                  </a>
                  <a href={url} download={`${quoPDFData.id}.pdf`}
                    style={{ flex: 1, padding: "12px 0", borderRadius: 10, background: "#22c55e22", border: "1px solid #22c55e44", color: "#4ade80", fontWeight: 700, fontSize: 13, textAlign: "center", textDecoration: "none" }}>
                    ⬇️ Download
                  </a>
                </div>
              );
            }}
          </BlobProvider>
          <div style={{ marginTop: 10, padding: "8px 12px", background: cs.card, borderRadius: 8, fontSize: 12, color: cs.muted }}>
            Customer: <strong style={{ color: cs.text }}>{quoPDFData.customer}</strong> · Total: <strong style={{ color: cs.accent }}>{fmt(quoPDFData.total)}</strong>
          </div>
        </div>
      </div>
    )}

    {/* Voucher Admin sub-view */}
    {invoiceSubTab === "voucher" && (
      <VoucherAdminTab
        voucherList={voucherList}
        voucherStats={voucherStats}
        voucherFilter={voucherFilter}
        setVoucherFilter={setVoucherFilter}
        voucherSearch={voucherSearch}
        setVoucherSearch={setVoucherSearch}
        voucherLoading={voucherLoading}
        voucherError={voucherError}
        voucherPage={voucherPage}
        loadVouchers={loadVouchers}
        apiHeaders={apiHeaders}
        showNotif={showNotif}
        fmt={fmt}
      />
    )}

    {/* Pending AI sub-view (Owner/Admin) */}
    {invoiceSubTab === "pending_ai" && (
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {["Owner", "Admin"].includes(currentUser?.role) && (
          <PaymentInboxHealthPanel apiHeaders={apiHeaders} inbox={paymentInbox} pendingCount={pendingPaymentCount}
            refreshKey={mediaHealthRefreshKey}
            onOpenPending={() => pendingProofListRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} />
        )}
        <div ref={pendingProofListRef} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <div style={{ fontSize: 12, color: cs.muted }}>
            Hanya bukti pembayaran. Foto AC, ulasan, invoice/tagihan dan media yang belum teridentifikasi tidak masuk daftar ini. Gangguan pembacaan AI tersedia di Rincian media.
          </div>
          <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => { setShowArchivedPayments(!showArchivedPayments); if (!showArchivedPayments) loadArchivedPayments(); }}
            style={{ background: cs.card, border: "1px solid " + cs.border, color: cs.text, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>
            {showArchivedPayments ? "Tutup arsip" : "Arsip bukti"}
          </button>
          <button onClick={loadPendingPayments} disabled={loadingPendingPayments}
            style={{ background: cs.card, border: "1px solid " + cs.border, color: cs.text, borderRadius: 8, padding: "6px 12px", fontSize: 12, cursor: "pointer" }}>
            {loadingPendingPayments ? "Loading..." : "↻ Refresh"}
          </button>
          </div>
        </div>
        {showArchivedPayments && <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: 14 }}>
          <div style={{ fontWeight: 700, color: cs.text, marginBottom: 8 }}>Arsip bukti WA ({archivedPayments.length})</div>
          <div style={{ fontSize: 12, color: cs.muted, marginBottom: 10 }}>Salinan media tersimpan di R2. Pulihkan satu bukti untuk meninjaunya kembali di Pending AI.</div>
          {archivedLoading && <div style={{ color: cs.muted }}>Memuat arsip...</div>}
          {!archivedLoading && archivedPayments.length === 0 && <div style={{ color: cs.muted }}>Belum ada bukti yang diarsipkan.</div>}
          {archivedPayments.map(item => <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "9px 0", borderTop: "1px solid " + cs.border }}>
            <PaymentEvidencePreview url={`/api/foto?key=${encodeURIComponent(item.archive_r2_key)}`} />
            <div style={{ flex: 1, color: cs.text, fontSize: 12 }}>
              <b>{item.payment_suggestions?.sender_name || item.payment_suggestions?.phone || "Bukti WA"}</b>
              <div style={{ color: cs.muted }}>{item.payment_suggestions?.phone || "—"} · {item.payment_suggestions?.amount ? fmt(item.payment_suggestions.amount) : "Nominal belum terbaca"} · {new Date(item.archived_at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" })}</div>
            </div>
            <button onClick={() => restoreArchivedPayment(item)} disabled={!!archiveBusyId}
              style={{ background: cs.surface, border: "1px solid " + cs.border, color: cs.text, borderRadius: 8, padding: "6px 10px", cursor: "pointer" }}>
              {archiveBusyId === item.id ? "Memulihkan..." : "Pulihkan"}
            </button>
          </div>)}
        </div>}
        {pendingPayments.length === 0 && !loadingPendingPayments && (
          <div style={{ padding: 24, background: cs.card, borderRadius: 10, textAlign: "center", color: cs.muted, fontSize: 13 }}>
            Tidak ada bukti TF menunggu validasi.
          </div>
        )}
        {pendingPayments.map(sug => {
          const ai = sug.ai_extractions || {};
          const candidates = findInvoiceCandidates(sug);
          const isTextOnly = sug.source === "text" && !sug.image_url;
          const isManualRecovery = isTextOnly || sug.match_source === "wa_image_review" || !!sug.restored_from_archive_at || (!!sug.media_job_id && !sug.amount);
          const conf = isManualRecovery ? "REVIEW" : (sug.ai_extractions?.confidence || "?");
          const confColor = conf === "HIGH" ? "#10b981" : conf === "MEDIUM" ? "#f59e0b" : "#ef4444";
          const selected = pendingSelectedInvoice[sug.id] || sug.invoice_id || null;
          return (
            <div key={sug.id} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: 14, display: "flex", gap: 14 }}>
              {sug.image_url && <PaymentEvidencePreview url={sug.image_url} />}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                  <span style={{ fontSize: 18, fontWeight: 800, color: cs.text }}>{sug.amount ? fmt(sug.amount) : "Nominal belum terbaca"}</span>
                  <span style={{ fontSize: 10, fontWeight: 700, padding: "2px 8px", borderRadius: 6, background: confColor + "22", color: confColor }}>{conf}</span>
                  {sug.forwarded_to_group && <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 6, background: "#ec489922", color: "#ec4899" }}>📥 Auto-forwarded</span>}
                  {isManualRecovery && <span style={{ fontSize: 10, padding: "2px 8px", borderRadius: 6, background: "#f59e0b22", color: "#f59e0b" }}>⚠ Belum dipastikan AI · cek manual</span>}
                </div>
                <div style={{ fontSize: 12, color: cs.text, marginBottom: 4 }}>🏦 {sug.bank || "—"} · 📅 {sug.transfer_date || "—"}</div>
                <div style={{ fontSize: 12, color: cs.muted, marginBottom: 8 }}>👤 {sug.sender_name || "—"} ({sug.phone || "—"})</div>
                {ai.notes && <div style={{ fontSize: 11, color: cs.muted, fontStyle: "italic", marginBottom: 8 }}>🧠 {ai.notes}</div>}
                {isManualRecovery && sug.raw_message && <div style={{ fontSize: 11, color: cs.yellow, marginBottom: 8, whiteSpace: "pre-wrap" }}>{sug.raw_message}</div>}
                {isTextOnly && <div style={{ fontSize: 11, color: cs.yellow, marginBottom: 8 }}>Bukti hanya berupa teks WA. Cocokkan dengan mutasi bank atau minta foto bukti sebelum mencatat pelunasan.</div>}

                <div style={{ marginTop: 8, padding: 10, background: cs.surface, borderRadius: 8 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted }}>Match Candidates ({candidates.length})</div>
                    <button onClick={() => setManualPickerOpen(s => ({ ...s, [sug.id]: !s[sug.id] }))}
                      style={{ background: "transparent", border: "1px solid " + cs.border, color: cs.muted, borderRadius: 6, padding: "3px 10px", fontSize: 10, cursor: "pointer" }}>
                      {manualPickerOpen[sug.id] ? "✕ Tutup" : "🔍 Cari Manual"}
                    </button>
                  </div>
                  {candidates.length === 0 && !manualPickerOpen[sug.id] && (
                    <div style={{ fontSize: 11, color: cs.muted }}>Tidak ada invoice UNPAID yang cocok. Klik "Cari Manual" untuk pilih invoice lain.</div>
                  )}
                  {candidates.map(({ inv, cust, score }) => (
                    <label key={inv.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "5px 0", cursor: "pointer", fontSize: 12, color: cs.text }}>
                      <input type="radio" name={`cand-${sug.id}`}
                        checked={selected === inv.id}
                        onChange={() => setPendingSelectedInvoice(s => ({ ...s, [sug.id]: inv.id }))} />
                      <span><b>{inv.customer || cust.name || "?"}</b> · {inv.id} · {fmt(inv.total)} · <span style={{ color: cs.muted }}>{inv.status}</span> · <span style={{ color: "#10b981", fontSize: 10 }}>score {score}</span>
                        {paymentWithholdingReview(inv, sug).eligible && <small style={{ display: "block", color: cs.yellow }}>Kemungkinan potongan PPh · wajib konfirmasi admin, bukan kecocokan pasti</small>}</span>
                    </label>
                  ))}

                  {/* Manual picker — search by customer name / invoice id */}
                  {manualPickerOpen[sug.id] && (
                    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid " + cs.border + "44" }}>
                      <input
                        value={manualPickerSearch[sug.id] || ""}
                        onChange={e => setManualPickerSearch(s => ({ ...s, [sug.id]: e.target.value }))}
                        placeholder="Cari nama customer atau ID invoice..."
                        style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 6, color: cs.text, padding: "6px 10px", fontSize: 12, outline: "none", marginBottom: 8 }}
                      />
                      {(() => {
                        const q = (manualPickerSearch[sug.id] || "").toLowerCase().trim();
                        if (!q) return <div style={{ fontSize: 11, color: cs.muted }}>Ketik nama/ID untuk cari.</div>;
                        const results = (invoicesDataMerged || invoicesData || [])
                          .filter(i => INVOICE_UNPAID_STATUSES.includes(i.status))
                          .filter(i => {
                            const c = (customersData || []).find(x => x.id === i.customer_id) || {};
                            return (i.customer || c.name || "").toLowerCase().includes(q) || String(i.id).toLowerCase().includes(q);
                          })
                          .slice(0, 8);
                        if (results.length === 0) return <div style={{ fontSize: 11, color: cs.muted }}>Tidak ada invoice unpaid yang match "{q}".</div>;
                        return results.map(inv => {
                          const cust = (customersData || []).find(x => x.id === inv.customer_id) || {};
                          return (
                            <label key={inv.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0", cursor: "pointer", fontSize: 11, color: cs.text }}>
                              <input type="radio" name={`cand-${sug.id}`}
                                checked={selected === inv.id}
                                onChange={() => setPendingSelectedInvoice(s => ({ ...s, [sug.id]: inv.id }))} />
                              <span><b>{inv.customer || cust.name || "?"}</b> · {inv.id} · {fmt(inv.total)} · <span style={{ color: cs.muted }}>{inv.status}</span></span>
                            </label>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>

                <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                  <button disabled={pendingPaymentBusy === sug.id || !selected || isTextOnly} onClick={() => handleLinkPayment(sug)}
                    style={{ background: "#10b98122", border: "1px solid #10b98155", color: "#10b981", borderRadius: 8, padding: "6px 14px", fontSize: 12, fontWeight: 700, cursor: selected && !isTextOnly ? "pointer" : "not-allowed", opacity: selected && !isTextOnly ? 1 : 0.5 }}>
                    ✓ Periksa & Link Pembayaran
                  </button>
                  <button disabled={pendingPaymentBusy === sug.id} onClick={() => handleRejectPayment(sug)}
                    style={{ background: "#ef444422", border: "1px solid #ef444455", color: "#ef4444", borderRadius: 8, padding: "6px 14px", fontSize: 12, cursor: "pointer" }}>
                    ✕ Reject
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    )}

    {/* Invoice view (default) */}
    {invoiceSubTab === "invoice" && <>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
      <div style={{ fontWeight: 700, fontSize: 18, color: cs.text }}>🧾 Invoice <span style={{ fontSize: 13, color: cs.muted, fontWeight: 400 }}>({filteredInv.length})</span></div>
      <button onClick={exportInvoiceCsv}
        title="Unduh CSV daftar invoice sesuai filter aktif (status, total, terbayar, sisa, umur tunggakan) — untuk penagihan & rekonsiliasi"
        style={{ background: cs.card, border: "1px solid " + cs.border, color: cs.text, padding: "8px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
        ⬇️ CSV / AR
      </button>
      {currentUser?.role !== "Finance" && (
        <button onClick={() => setShowAcUnitModal(true)} style={{
          background: "#f59e0b22", border: "1px solid #f59e0b55", color: "#f59e0b",
          padding: "8px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 12
        }}>🛒 Jual Unit AC</button>
      )}
      <button onClick={() => {
        const unpaid = (invoicesDataMerged || invoicesData).filter(i => i.status === "UNPAID" || i.status === "OVERDUE");
        if (unpaid.length === 0) { showNotif("Tidak ada invoice UNPAID/OVERDUE."); return; }
        const ok = window.confirm(`Kirim reminder WhatsApp ke ${unpaid.length} customer dengan invoice belum lunas?\n\nYakin ingin melanjutkan?`);
        if (!ok) return;
        unpaid.forEach(inv => invoiceReminderWA(inv));
        showNotif(`📨 Reminder dikirim ke ${unpaid.length} customer`);
      }}
        style={{ background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "8px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
        🔔 Kirim Reminder ({unpaidCnt})
      </button>
      {currentUser?.role !== "Finance" && (
        <button onClick={() => {
          if (mergeStage) { exitMergeMode(); return; }
          if (mergeCandidates.length === 0) {
            showNotif("Tidak ada customer dengan lebih dari 1 invoice");
            return;
          }
          setMergeStage("picker");
        }}
          style={{
            background: mergeStage ? cs.accent : cs.accent + "22",
            border: "1px solid " + cs.accent + (mergeStage ? "" : "44"),
            color: mergeStage ? "#fff" : cs.accent,
            padding: "8px 14px", borderRadius: 9, cursor: "pointer", fontWeight: 700, fontSize: 12
          }}
          title={mergeStage ? "Keluar mode gabung" : `Gabung 2-${MERGE_MAX} invoice dari customer yang sama jadi 1 PDF`}
        >
          {mergeStage ? "✕ Keluar Mode Gabung" : `🗂️ Mode Gabung Invoice (${mergeCandidates.length})`}
        </button>
      )}
      <button onClick={async () => {
        try {
          if (!window.XLSX) {
            await new Promise((res, rej) => {
              const s = document.createElement("script");
              s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
              s.onload = res; s.onerror = rej;
              document.head.appendChild(s);
            });
          }
          const XLSX = window.XLSX;
          const rows = filteredInv;
          const rangeLabel = invoiceDateFrom || invoiceDateTo
            ? `${invoiceDateFrom || "awal"}_sd_${invoiceDateTo || "skrg"}`
            : (invoiceFilter !== "Semua" ? invoiceFilter.replace(/\s/g, "_") : "Semua");
          const data = rows.map((inv, i) => ({
            "No": i + 1, "ID Invoice": inv.id || "-",
            "Tgl Dibuat": inv.created_at ? new Date(inv.created_at).toLocaleDateString("id-ID") : "-",
            "Customer": inv.customer || "-", "No HP": inv.phone || "-",
            "Layanan": inv.service || "-", "Unit": Array.isArray(inv.units) ? inv.units.length : (inv.units || 1),
            "Status": inv.status || "-", "Total (Rp)": inv.total || 0,
            "Dibayar (Rp)": inv.status === "PAID" ? (inv.total || 0) : (inv.paid_amount || 0),
            "Sisa (Rp)": inv.status === "PARTIAL_PAID" ? (inv.remaining_amount ?? ((inv.total||0)-(inv.paid_amount||0))) : (["UNPAID","OVERDUE"].includes(inv.status) ? (inv.total||0) : 0),
            "Teknisi": inv.teknisi || "-",
            "Tgl Bayar": inv.paid_at ? new Date(inv.paid_at).toLocaleDateString("id-ID") : "-",
            "Metode Bayar": inv.paid_method || "-",
          }));
          const totalPaid = rows.filter(i => i.status === "PAID").reduce((s, i) => s + (i.total || 0), 0);
          const totalPartial = rows.filter(i => i.status === "PARTIAL_PAID").reduce((s, i) => s + (i.paid_amount || 0), 0);
          const totalUnpaid = rows.filter(i => ["UNPAID", "OVERDUE"].includes(i.status)).reduce((s, i) => s + (i.total || 0), 0);
          const summary = [
            { "Keterangan": "Total Invoice", "Nilai": rows.length },
            { "Keterangan": "Invoice PAID", "Nilai": rows.filter(i => i.status === "PAID").length },
            { "Keterangan": "Invoice PARTIAL", "Nilai": rows.filter(i => i.status === "PARTIAL_PAID").length },
            { "Keterangan": "Invoice UNPAID", "Nilai": rows.filter(i => i.status === "UNPAID").length },
            { "Keterangan": "Invoice OVERDUE", "Nilai": rows.filter(i => i.status === "OVERDUE").length },
            { "Keterangan": "Omset Terbayar (Rp)", "Nilai": totalPaid },
            { "Keterangan": "Partial Terbayar (Rp)", "Nilai": totalPartial },
            { "Keterangan": "Belum Terbayar (Rp)", "Nilai": totalUnpaid },
          ];
          const wb = XLSX.utils.book_new();
          const ws1 = XLSX.utils.json_to_sheet(data);
          ws1["!cols"] = [{ wch: 4 }, { wch: 22 }, { wch: 13 }, { wch: 20 }, { wch: 14 }, { wch: 16 }, { wch: 5 }, { wch: 15 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 12 }, { wch: 12 }, { wch: 12 }];
          const ws2 = XLSX.utils.json_to_sheet(summary);
          ws2["!cols"] = [{ wch: 22 }, { wch: 16 }];
          XLSX.utils.book_append_sheet(wb, ws1, "Invoice");
          XLSX.utils.book_append_sheet(wb, ws2, "Summary");
          XLSX.writeFile(wb, `Invoice_${rangeLabel}_${getLocalDate()}.xlsx`);
          showNotif(`✅ Export ${rows.length} invoice → .xlsx berhasil!`);
        } catch (err) { showNotif("❌ Export gagal: " + err.message); }
      }}
        style={{
          background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green,
          padding: "8px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 13,
          display: "flex", alignItems: "center", gap: 6
        }}>
        📊 Export XLSX ({filteredInv.length})
      </button>
      {(currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
        <div style={{
          display: "flex", alignItems: "center", gap: 6,
          background: cs.surface, border: "1px solid " + cs.border, borderRadius: 8, padding: "4px 8px"
        }}>
          <span style={{ fontSize: 11, color: cs.muted, whiteSpace: "nowrap" }}>📥 Rekap Harian:</span>
          <input type="date" id="rekapDatePickerInv"
            defaultValue={TODAY}
            style={{
              background: cs.card, border: "1px solid " + cs.border, borderRadius: 6,
              padding: "4px 8px", fontSize: 11, color: cs.text, colorScheme: "dark", cursor: "pointer"
            }}
          />
          <button
            onClick={() => {
              const d = document.getElementById("rekapDatePickerInv")?.value || TODAY;
              downloadRekapHarian(d);
            }}
            style={{
              background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent,
              padding: "5px 12px", borderRadius: 7, cursor: "pointer", fontWeight: 700, fontSize: 12,
              whiteSpace: "nowrap"
            }}>
            ⬇️ Download
          </button>
        </div>
      )}
    </div>
    {/* ── Date range picker + Download rekap ── */}
    <div style={{
      display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap",
      background: cs.surface, border: "1px solid " + cs.border, borderRadius: 10, padding: "8px 12px"
    }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: cs.muted, whiteSpace: "nowrap" }}>📅 Filter Tanggal:</span>
      <input type="date" value={invoiceDateFrom}
        onChange={e => { setInvoiceDateFrom(e.target.value); setInvoicePage(1); }}
        style={{
          background: cs.card, border: "1px solid " + cs.border, borderRadius: 7,
          padding: "5px 9px", fontSize: 12, color: cs.text, colorScheme: "dark", cursor: "pointer"
        }}
      />
      <span style={{ fontSize: 12, color: cs.muted }}>–</span>
      <input type="date" value={invoiceDateTo}
        onChange={e => { setInvoiceDateTo(e.target.value); setInvoicePage(1); }}
        style={{
          background: cs.card, border: "1px solid " + cs.border, borderRadius: 7,
          padding: "5px 9px", fontSize: 12, color: cs.text, colorScheme: "dark", cursor: "pointer"
        }}
      />
      {(invoiceDateFrom || invoiceDateTo) && (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 11, color: cs.accent, fontWeight: 600 }}>
            {filteredInv.length} invoice
          </span>
          <button onClick={() => { setInvoiceDateFrom(""); setInvoiceDateTo(""); setInvoicePage(1); }}
            style={{
              fontSize: 11, padding: "3px 10px", borderRadius: 99,
              background: cs.red + "22", border: "1px solid " + cs.red + "44",
              color: cs.red, cursor: "pointer", fontWeight: 600
            }}>
            ✕ Reset
          </button>
        </div>
      )}

      {/* ── Download sesuai filter tanggal aktif ── */}
      {(currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
        <button onClick={async () => {
          try {
            if (!window.XLSX) {
              await new Promise((res, rej) => {
                const s = document.createElement("script");
                s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
                s.onload = res; s.onerror = rej;
                document.head.appendChild(s);
              });
            }
            showNotif("⏳ Mengambil data dari server...");
            let q = supabase.from("invoices")
              .select("id,job_id,customer,phone,service,units,labor,material,discount,trade_in,trade_in_amount,total,status,due,paid_at,sent,sent_at,created_at,updated_at,teknisi,paid_method,paid_amount,remaining_amount,wa_sent_count,wa_last_sent_at,wa_last_sent_mode,wa_last_sent_by,wa_last_sent_method")
              .order("created_at", { ascending: false });
            if (invoiceDateFrom) q = q.gte("created_at", invoiceDateFrom + "T00:00:00");
            if (invoiceDateTo) q = q.lte("created_at", invoiceDateTo + "T23:59:59");
            const { data: rows, error } = await q;
            if (error) { showNotif("❌ Gagal fetch: " + error.message); return; }
            const label = invoiceDateFrom || invoiceDateTo
              ? `${invoiceDateFrom || "awal"}_sd_${invoiceDateTo || "skrg"}`
              : "Semua";
            const XLSX = window.XLSX;
            const data = (rows || []).map((inv, i) => ({
              "No": i + 1,
              "ID Invoice": inv.id || "-",
              "Tgl Dibuat": inv.created_at ? new Date(inv.created_at).toLocaleDateString("id-ID") : "-",
              "Customer": inv.customer || "-",
              "No HP": inv.phone || "-",
              "Layanan": inv.service || "-",
              "Unit": inv.units || 1,
              "Teknisi": inv.teknisi || "-",
              "Status": inv.status || "-",
              "Jasa (Rp)": inv.labor || 0,
              "Material (Rp)": inv.material || 0,
              "Discount (Rp)": inv.discount || 0,
              "Trade-In (Rp)": inv.trade_in ? (inv.trade_in_amount || 0) : 0,
              "Total (Rp)": inv.total || 0,
              "Dibayar (Rp)": inv.status === "PAID" ? (inv.total || 0) : (inv.paid_amount || 0),
              "Sisa (Rp)": inv.status === "PARTIAL_PAID" ? (inv.remaining_amount ?? ((inv.total||0)-(inv.paid_amount||0))) : (["UNPAID","OVERDUE"].includes(inv.status) ? (inv.total||0) : 0),
              "Tgl Bayar": inv.paid_at ? new Date(inv.paid_at).toLocaleDateString("id-ID") : "-",
              "Metode Bayar": inv.paid_method || "-",
            }));
            const totalPaid = (rows || []).filter(i => i.status === "PAID").reduce((s, i) => s + (i.total || 0), 0);
            const totalPartial = (rows || []).filter(i => i.status === "PARTIAL_PAID").reduce((s, i) => s + (i.paid_amount || 0), 0);
            const totalUnpaid = (rows || []).filter(i => ["UNPAID", "OVERDUE"].includes(i.status)).reduce((s, i) => s + (i.total || 0), 0);
            const totalDiskon = (rows || []).reduce((s, i) => s + (i.discount || 0) + (i.trade_in ? (i.trade_in_amount || 0) : 0), 0);
            const summary = [
              { "Keterangan": "Periode", "Nilai": label },
              { "Keterangan": "Total Invoice", "Nilai": (rows || []).length },
              { "Keterangan": "Invoice PAID", "Nilai": (rows || []).filter(i => i.status === "PAID").length },
              { "Keterangan": "Invoice PARTIAL", "Nilai": (rows || []).filter(i => i.status === "PARTIAL_PAID").length },
              { "Keterangan": "Invoice UNPAID", "Nilai": (rows || []).filter(i => i.status === "UNPAID").length },
              { "Keterangan": "Invoice OVERDUE", "Nilai": (rows || []).filter(i => i.status === "OVERDUE").length },
              { "Keterangan": "Omset Terbayar (Rp)", "Nilai": totalPaid },
              { "Keterangan": "Partial Terbayar (Rp)", "Nilai": totalPartial },
              { "Keterangan": "Belum Terbayar (Rp)", "Nilai": totalUnpaid },
              { "Keterangan": "Total Potongan/Diskon (Rp)", "Nilai": totalDiskon },
            ];
            const wb = XLSX.utils.book_new();
            const ws1 = XLSX.utils.json_to_sheet(data);
            ws1["!cols"] = [{ wch: 4 }, { wch: 22 }, { wch: 13 }, { wch: 20 }, { wch: 14 }, { wch: 18 }, { wch: 5 }, { wch: 14 }, { wch: 12 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 13 }, { wch: 14 }];
            const ws2 = XLSX.utils.json_to_sheet(summary);
            ws2["!cols"] = [{ wch: 24 }, { wch: 18 }];
            XLSX.utils.book_append_sheet(wb, ws1, "Invoice");
            XLSX.utils.book_append_sheet(wb, ws2, "Summary");
            XLSX.writeFile(wb, `Invoice_${label}_${getLocalDate()}.xlsx`);
            showNotif(`✅ Export ${(rows || []).length} invoice berhasil!`);
          } catch (err) { showNotif("❌ Export gagal: " + err.message); }
        }}
          style={{
            marginLeft: "auto", fontSize: 11, padding: "4px 12px", borderRadius: 7, whiteSpace: "nowrap",
            background: cs.green + "20", border: "1px solid " + cs.green + "44", color: cs.green,
            cursor: "pointer", fontWeight: 700, display: "flex", alignItems: "center", gap: 5
          }}>
          ⬇️ Download {invoiceDateFrom || invoiceDateTo ? "Filter Ini" : "Semua"}
        </button>
      )}
    </div>

    {/* Search */}
    <div style={{ position: "relative" }}>
      <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", fontSize: 14, color: cs.muted, pointerEvents: "none" }}>🔍</span>
      <input id="searchInvoice" value={searchInvoice} onChange={e => { setSearchInvoice(smartSearchNormalize(e.target.value)); setInvoicePage(1); }}
        placeholder="Cari customer, telp, ID invoice, Job ID, atau teknisi..."
        style={{ width: "100%", background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px 10px 36px", color: cs.text, fontSize: 13, boxSizing: "border-box" }} />
      {searchInvoice && <button onClick={() => { setSearchInvoice(""); setInvoicePage(1); }} style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", color: cs.muted, cursor: "pointer", fontSize: 16 }}>✕</button>}
    </div>
    {searchInvoice && searchInvoice.length >= 2 && (
      <div style={{ fontSize: 11, color: cs.muted, marginTop: -8, paddingLeft: 4 }}>
        {searchLoading ? "🔎 Mencari di seluruh database..." : "📂 Termasuk hasil dari arsip lama (server search aktif)"}
      </div>
    )}
    {/* Status filter pills — SIM-3 */}
    {invoiceSubTab === "invoice" && (currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
      <button onClick={recoverPaymentMedia} disabled={recoveringMedia || loadingPendingPayments}
        style={{ alignSelf: "flex-start", background: cs.card, border: "1px solid " + cs.border, color: cs.accent, borderRadius: 8, padding: "6px 10px", cursor: recoveringMedia || loadingPendingPayments ? "wait" : "pointer", fontSize: 11 }}>
        {recoveringMedia ? "Mengantrekan bukti WA..." : "↻ Coba pulihkan bukti WA"}
      </button>
    )}
    {recoveryNotice && <div role="status" style={{ color: cs.muted, fontSize: 11, marginTop: -6 }}>{recoveryNotice}</div>}
    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
      {[
        ["Semua", cs.muted],
        ["Hari Ini", "#f97316"],
        ["PENDING_APPROVAL", cs.accent],
        ["UNPAID", cs.yellow],
        ["OVERDUE", cs.red],
        ["PARTIAL_PAID", "#06b6d4"],
        ["PAID", cs.green],
        ["Garansi", "#22d3ee"],
        ["Tanpa Bukti", "#f43f5e"],
      ].map(([s, col]) => {
        const todayStr = getLocalDate();
        // Badge pakai invoicesDataMerged (bukan invoicesData mentah) — sudah termasuk
        // invoice outstanding lama yang kepotong limit 300-baris-terbaru, supaya angka
        // di tombol tab konsisten dgn isi list yang muncul saat tab itu diklik.
        const cntSource = invoicesDataMerged || invoicesData;
        const tanpaBuktiCnt = cntSource.filter(i => i.status === "PAID" && i.total > 0 && !i.payment_proof_url && i.payment_proof_url !== "verified-no-proof").length;
        const cnt = s === "Semua" ? cntSource.length
          : s === "Hari Ini" ? cntSource.filter(inv => (inv.created_at || "").slice(0, 10) === todayStr).length
            : s === "Garansi" ? garansiAktif.length
              : s === "Tanpa Bukti" ? tanpaBuktiCnt
                : cntSource.filter(i => i.status === s).length;
        const showBadge = s === "Garansi" && garansiKritis.length > 0;
        const showTanpaBuktiBadge = s === "Tanpa Bukti" && tanpaBuktiCnt > 0;
        return (
          <button key={s} onClick={() => { setInvoiceFilter(s); setInvoicePage(1); }}
            style={{
              padding: "6px 14px", borderRadius: 99, border: "1px solid " + (invoiceFilter === s ? col : cs.border),
              background: invoiceFilter === s ? col + "22" : cs.card, color: invoiceFilter === s ? col : cs.muted,
              cursor: "pointer", fontSize: 12, fontWeight: invoiceFilter === s ? 700 : 500, position: "relative"
            }}>
            {s === "Semua" ? "Semua" : s === "PENDING_APPROVAL" ? "Approval" : s === "PARTIAL_PAID" ? "💳 Partial" : s === "Garansi" ? "🛡️ Garansi" : s === "Tanpa Bukti" ? "⚠️ Tanpa Bukti" : s} ({cnt})
            {showBadge && <span style={{ position: "absolute", top: -4, right: -4, background: "#ef4444", color: "#fff", borderRadius: 99, fontSize: 9, padding: "1px 5px", fontWeight: 800 }}>{garansiKritis.length}</span>}
            {showTanpaBuktiBadge && <span style={{ position: "absolute", top: -4, right: -4, background: "#f43f5e", color: "#fff", borderRadius: 99, fontSize: 9, padding: "1px 5px", fontWeight: 800 }}>{tanpaBuktiCnt}</span>}
          </button>
        );
      })}
    </div>
    {/* Group Payment banner — muncul jika ada customer multi-invoice */}
    {multiInvoiceCustomers.length > 0 && (currentUser?.role === "Owner" || currentUser?.role === "Admin") && setGroupPaymentCtx && (
      <div style={{ background: "#06b6d418", border: "1px solid #06b6d444", borderRadius: 10, padding: "10px 14px", display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: "#06b6d4" }}>💳 Multi-Invoice</span>
        <span style={{ fontSize: 12, color: cs.muted, flex: 1 }}>
          {multiInvoiceCustomers.length} customer punya {multiInvoiceCustomers.reduce((s,[,arr]) => s + arr.length, 0)} invoice unpaid
        </span>
        {(() => {
          // Buka Group Payment untuk 1 customer (+ tarik bukti bayar WA yang ditangkap AI).
          const openGroupPay = (phone, invs) => {
            const due = invs.reduce((s, i) => s + groupInvoiceBalance(i), 0);
            const sugg = groupPaymentProof(paymentSuggestions, phone, invs);
            setGroupPaymentCtx({
              phone, invoices: invs,
              suggestedAmount: due,
              proofUrl: sugg?.image_url || null,
              method: "transfer",
              suggId: sugg?.id || null,
            });
            setMultiMoreOpen(false);
          };
          const pill = (phone, invs) => `${invs[0]?.customer || phone} (${invs.length} inv · ${fmt(invs.reduce((s, i) => s + groupInvoiceBalance(i), 0))})`;
          const rest = multiInvoiceCustomers.slice(3);
          return (
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", position: "relative" }}>
              {multiInvoiceCustomers.slice(0, 3).map(([phone, invs]) => (
                <button key={phone} onClick={() => openGroupPay(phone, invs)}
                  style={{ background: "#06b6d422", border: "1px solid #06b6d466", color: "#06b6d4", padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                  {pill(phone, invs)}
                </button>
              ))}
              {rest.length > 0 && (
                <div style={{ position: "relative" }}>
                  <button onClick={() => setMultiMoreOpen(o => !o)}
                    style={{ background: "#06b6d418", border: "1px solid #06b6d466", color: "#06b6d4", padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
                    +{rest.length} lainnya {multiMoreOpen ? "▲" : "▼"}
                  </button>
                  {multiMoreOpen && (
                    <>
                      {/* klik luar → tutup */}
                      <div onClick={() => setMultiMoreOpen(false)} style={{ position: "fixed", inset: 0, zIndex: 40 }} />
                      <div style={{ position: "absolute", top: "calc(100% + 4px)", right: 0, zIndex: 41, background: cs.card, border: "1px solid #06b6d466", borderRadius: 10, boxShadow: "0 8px 24px #0008", minWidth: 260, maxHeight: 320, overflowY: "auto", padding: 4 }}>
                        {rest.map(([phone, invs]) => (
                          <button key={phone} onClick={() => openGroupPay(phone, invs)}
                            style={{ display: "flex", justifyContent: "space-between", gap: 10, width: "100%", background: "transparent", border: "none", borderRadius: 7, padding: "8px 10px", cursor: "pointer", fontSize: 12, color: cs.text, textAlign: "left" }}
                            onMouseEnter={e => e.currentTarget.style.background = "#06b6d418"}
                            onMouseLeave={e => e.currentTarget.style.background = "transparent"}>
                            <span style={{ fontWeight: 700 }}>{invs[0]?.customer || phone}</span>
                            <span style={{ color: "#06b6d4", whiteSpace: "nowrap" }}>{invs.length} inv · {fmt(invs.reduce((s, i) => s + (i.total || 0), 0))}</span>
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </div>
    )}

    {invoiceFilter === "Tanpa Bukti" && (
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <button
          disabled={scanningBukti}
          onClick={async () => {
            setScanningBukti(true);
            try {
              const headers = apiHeaders ? await apiHeaders() : {};
              const res = await fetch("/api/cron-reminder?task=bukti-bayar", { method: "GET", headers });
              const json = await res.json().catch(() => ({}));
              if (!res.ok || json.error) throw new Error(json.error || `HTTP ${res.status}`);
              const updated = json.updated ?? 0;
              if (updated > 0) {
                const { data } = await supabase
                  .from("invoices")
                  .select("id,job_id,customer,phone,service,units,labor,material,discount,trade_in,trade_in_amount,total,status,due,paid_at,sent,sent_at,created_at,updated_at,follow_up,teknisi,garansi_days,garansi_expires,paid_method,materials_detail,payment_proof_url,repair_gratis,wa_sent_count,wa_last_sent_at,wa_last_sent_mode,wa_last_sent_by,wa_last_sent_method")
                  .order("created_at", { ascending: false })
                  .limit(300);
                if (data) setInvoicesData(data);
                showNotif(`Scan selesai — ${updated} bukti bayar ditemukan & dilink`);
              } else {
                showNotif("Scan selesai — tidak ada saran bukti WA yang cocok otomatis. Periksa Pending AI atau Lampirkan Bukti.");
              }
            } catch (e) {
              showNotif("Scan gagal: " + e.message);
            } finally {
              setScanningBukti(false);
            }
          }}
          style={{
            padding: "7px 16px", borderRadius: 8, border: "1px solid #f43f5e66",
            background: scanningBukti ? cs.surface : "#f43f5e18", color: scanningBukti ? cs.muted : "#f43f5e",
            cursor: scanningBukti ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 600,
          }}>
          {scanningBukti ? "Sedang scan saran WA..." : "Scan Bukti WA"}
        </button>
        {/* Verifikasi pembayaran tanpa file bukti — hanya Finance & Owner. */}
        {(currentUser?.role === "Finance" || currentUser?.role === "Owner") && (() => {
          const targets = filteredInv.filter(i => i.status === "PAID" && i.total > 0 && !i.repair_gratis && !i.payment_proof_url);
          if (targets.length === 0) return null;
          return (
            <>
              <button
                disabled={confirmingCash || confirmingNoProof}
                onClick={() => acknowledgeWithoutProof("cash", targets)}
                style={{
                  padding: "7px 16px", borderRadius: 8, border: "1px solid #10b98166",
                  background: confirmingCash ? cs.surface : "#10b98118", color: confirmingCash ? cs.muted : "#10b981",
                  cursor: confirmingCash || confirmingNoProof ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 600,
                }}>
                {confirmingCash ? "Memproses..." : `✓ Konfirmasi Cash (${targets.length})`}
              </button>
              <button
                disabled={confirmingCash || confirmingNoProof}
                onClick={() => acknowledgeWithoutProof("no_proof", targets)}
                title="Sahkan bahwa invoice memang lunas walau file bukti tidak tersedia"
                style={{
                  padding: "7px 16px", borderRadius: 8, border: "1px solid #f59e0b66",
                  background: confirmingNoProof ? cs.surface : "#f59e0b18", color: confirmingNoProof ? cs.muted : "#f59e0b",
                  cursor: confirmingCash || confirmingNoProof ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 700,
                }}>
                {confirmingNoProof ? "Memproses..." : `✓ Lunas Tanpa Bukti (${targets.length})`}
              </button>
            </>
          );
        })()}
        <span style={{ fontSize: 11, color: cs.muted }}>Scan bukti R2, konfirmasi Cash, atau sahkan Lunas Tanpa Bukti secara manual</span>
      </div>
    )}

    {/* ── Retry panel: muncul jika pengiriman terakhir gagal ── */}
    {lastFailedMerge && (
      <div style={{
        background: "#f59e0b18", border: "1px solid #f59e0b66", borderRadius: 10,
        padding: "10px 14px", display: "flex", alignItems: "center", justifyContent: "space-between",
        flexWrap: "wrap", gap: 10
      }}>
        <div style={{ fontSize: 12, color: cs.text }}>
          <b style={{ color: "#f59e0b" }}>⚠️ Pengiriman terakhir gagal</b>
          <span style={{ marginLeft: 8, color: cs.muted }}>
            {lastFailedMerge.invList.length} invoice ke {lastFailedMerge.customer} ({lastFailedMerge.phone}) — {lastFailedMerge.ts.toLocaleTimeString("id-ID")}
          </span>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={handleRetryFailed} disabled={mergeSending}
            style={{
              background: mergeSending ? cs.muted + "44" : "#f59e0b",
              border: "none", color: "#fff",
              padding: "7px 14px", borderRadius: 8,
              cursor: mergeSending ? "not-allowed" : "pointer",
              fontWeight: 700, fontSize: 12
            }}>
            {mergeSending ? "⏳ Mengirim..." : "🔄 Coba Lagi"}
          </button>
          <button onClick={dismissRetry}
            style={{ background: "transparent", border: "1px solid " + cs.muted + "55", color: cs.muted, padding: "6px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
            Tutup
          </button>
        </div>
      </div>
    )}

    {/* ── Mode Gabung — banner instruksi (stage select) ── */}
    {mergeMode && (() => {
      const cust = pageInv[0] || {};
      return (
        <div style={{
          background: cs.accent + "12", border: "1px dashed " + cs.accent + "66", borderRadius: 10,
          padding: "10px 14px", marginBottom: 4, display: "flex", justifyContent: "space-between",
          alignItems: "center", flexWrap: "wrap", gap: 10
        }}>
          <div style={{ fontSize: 12, color: cs.text }}>
            <b style={{ color: cs.accent }}>🗂️ Mode Gabung Invoice — {cust.customer || "—"}</b>
            <span style={{ marginLeft: 8, color: cs.muted }}>
              📱 {cust.phone || "—"} · {pageInv.length} invoice tersedia · centang 2-{MERGE_MAX} untuk gabung
            </span>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            <button onClick={() => { setMergeStage("picker"); setMergeSelectedIds([]); }}
              style={{ background: "transparent", border: "1px solid " + cs.accent + "66", color: cs.accent, padding: "4px 10px", borderRadius: 6, cursor: "pointer", fontSize: 11, fontWeight: 600 }}>
              ← Ganti Customer
            </button>
            {mergeSelectedIds.length > 0 && (
              <button onClick={clearMergeSelection}
                style={{ background: "transparent", border: "1px solid " + cs.muted + "55", color: cs.muted, padding: "4px 10px", borderRadius: 6, cursor: "pointer", fontSize: 11 }}>
                Bersihkan ({mergeSelectedIds.length})
              </button>
            )}
          </div>
        </div>
      );
    })()}

    <div style={{ display: "grid", gap: 12 }}>
      {pageInv.map(inv => {
        const isSelected = mergeMode && mergeSelectedIds.includes(inv.id);
        const atCapacity = mergeMode && !isSelected && mergeSelectedIds.length >= MERGE_MAX;
        const pendingProofs = INVOICE_UNPAID_STATUSES.includes(inv.status) ? pendingProofsForInvoice(pendingPayments, inv) : [];
        const pendingProof = pendingProofs[0];
        const dismissedProof = !pendingProof && INVOICE_UNPAID_STATUSES.includes(inv.status)
          ? dismissedProofsForInvoice(dismissedPayments, inv)[0] : null;
        return (
        <div key={inv.id} style={{
          background: isSelected ? cs.accent + "12" : cs.card,
          border: "2px solid " + (isSelected ? cs.accent : (statusColor[inv.status] || cs.border) + "44"),
          opacity: atCapacity ? 0.5 : 1,
          borderRadius: 14, padding: isMobile ? 12 : 18, minWidth: 0,
          transition: "all 0.15s",
        }}>
          <div style={{ display: "flex", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 12 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", minWidth: 0 }}>
              {mergeMode && (
                <input
                  type="checkbox"
                  checked={isSelected}
                  disabled={atCapacity}
                  onChange={() => toggleMergeId(inv.id)}
                  style={{ width: 20, height: 20, cursor: atCapacity ? "not-allowed" : "pointer", accentColor: cs.accent }}
                  title={atCapacity ? `Maksimal ${MERGE_MAX} invoice per gabungan` : "Pilih invoice untuk digabung"}
                />
              )}
              <span style={{ fontFamily: "monospace", fontWeight: 800, color: cs.accent, fontSize: 14 }}>{inv.id}</span>
              <span style={{ fontSize: 10, padding: "3px 8px", borderRadius: 99, background: (statusColor[inv.status] || cs.muted) + "22", color: statusColor[inv.status] || cs.muted, border: "1px solid " + (statusColor[inv.status] || cs.muted) + "44", fontWeight: 700 }}>{inv.status.replace(/_/g, " ")}</span>
              {inv.pph23 && <span style={{ fontSize: 10, padding: "3px 8px", borderRadius: 99, background: "#0ea5e922", color: "#38bdf8", border: "1px solid #0ea5e944", fontWeight: 700 }} title={`PPh 23 dipotong customer: ${fmt(Number(inv.pph23_amount) || 0)}`}>
                PPh 23 {(selectedPph23Rate(inv.labor, inv.pph23_amount) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 })}%
              </span>}
              {inv.follow_up > 0 && <span style={{ fontSize: 10, color: cs.yellow }}>Follow-up: {inv.follow_up}x</span>}
              {/* Badge audit kirim WA — tampil jika sudah pernah dikirim */}
              {(inv.wa_sent_count || 0) > 0 && (
                <span
                  title={`Terakhir kirim: ${inv.wa_last_sent_at ? new Date(inv.wa_last_sent_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}${inv.wa_last_sent_by ? " oleh " + inv.wa_last_sent_by : ""}${inv.wa_last_sent_method ? " via " + inv.wa_last_sent_method : ""}${inv.wa_last_sent_mode ? " (" + inv.wa_last_sent_mode + ")" : ""}`}
                  style={{ fontSize: 10, padding: "2px 6px", borderRadius: 99, background: "#25D36618", color: "#25D366", border: "1px solid #25D36644", fontWeight: 700 }}>
                  📨 {inv.wa_sent_count}x{inv.wa_last_sent_mode === "merged" ? " (gabung)" : ""}
                </span>
              )}
              {/* Badge multi-hari: sejak 1 order = 1 invoice (11 Agu 2026), invoice ini hanya
                  mewakili SATU hari kerja dari job multi-hari — badge menyebut hari keberapa
                  supaya tidak disangka mencakup seluruh hari (dulu memang begitu). */}
              {(() => {
                const ord = (ordersData || []).find(o => o.id === inv.job_id);
                if (!ord?.is_multi_day) return null;
                const parentId = ord.parent_job_id || ord.id;
                const totalDays = 1 + (ordersData || []).filter(o => o.parent_job_id === parentId && o.is_multi_day).length;
                return (
                  <span title="Job multi-hari — tiap hari ditagih dengan invoice terpisah"
                    style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: "#f9731618", color: "#f97316", border: "1px solid #f9731644", fontWeight: 700 }}>
                    📋 Hari {ord.day_number || 1}/{totalDays}
                  </span>
                );
              })()}
              {/* P4: Badge link ke quotation asal */}
              {inv.quotation_id && (
                <span
                  onClick={e => { e.stopPropagation(); setActiveMenu?.("quotations"); }}
                  style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, background: "#6366f118", color: "#a5b4fc", border: "1px solid #6366f144", fontWeight: 700, cursor: "pointer" }}
                  title={"Dari Quotation " + inv.quotation_id}>
                  📋 {inv.quotation_id}
                </span>
              )}
              {/* Perbandingan invoice vs penawaran (warning bila selisih > 10%) */}
              {(() => {
                const c = quoCompare(inv);
                if (!c) return null;
                const sign = c.diff > 0 ? "+" : "";
                return (
                  <span
                    style={{ fontSize: 10, padding: "2px 8px", borderRadius: 99, fontWeight: 700,
                      background: c.over ? "#ef444418" : "#22c55e18", color: c.over ? "#f87171" : "#4ade80",
                      border: "1px solid " + (c.over ? "#ef444444" : "#22c55e44") }}
                    title={`Penawaran ${fmt(c.quoTotal)} → Invoice ${fmt(c.invTotal)}`}>
                    {c.over ? "⚠️ " : "≈ "}vs penawaran {sign}{fmt(c.diff)} ({sign}{Math.round(c.pct * 100)}%)
                  </span>
                );
              })()}
              {inv.garansi_expires && (() => {
                const daysLeft = Math.ceil((new Date(inv.garansi_expires) - new Date()) / 86400000);
                if (daysLeft < 0) return <span style={{ fontSize: 10, color: cs.muted, background: cs.surface, padding: "1px 6px", borderRadius: 4 }}>🔒 Garansi selesai</span>;
                if (daysLeft <= 7) return <span style={{ fontSize: 10, color: "#ef4444", background: "#ef444418", padding: "1px 6px", borderRadius: 4, fontWeight: 700 }}>⚠️ Garansi {daysLeft}h lagi</span>;
                if (daysLeft <= 30) return <span style={{ fontSize: 10, color: cs.yellow, background: cs.yellow + "18", padding: "1px 6px", borderRadius: 4 }}>🛡️ Garansi {daysLeft}h</span>;
                return <span style={{ fontSize: 10, color: cs.green, background: cs.green + "18", padding: "1px 6px", borderRadius: 4 }}>✅ Garansi {daysLeft}h</span>;
              })()}
            </div>
            <div style={{ fontWeight: 800, fontSize: 18, color: cs.text, fontFamily: "monospace" }}>{fmt(inv.total)}</div>
          </div>
          {/* GAP 3 — breakdown nilai */}
          {inv.invoice_type === "ac_unit_sale" ? (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3,1fr)", gap: 6, marginBottom: 6, fontSize: 11 }}>
              <div style={{ background: "#f59e0b12", border: "1px solid #f59e0b33", borderRadius: 6, padding: "6px 10px" }}>
                <div style={{ color: "#f59e0b" }}>Unit AC</div>
                <div style={{ color: cs.text, fontWeight: 700 }}>{fmt(inv.unit_ac_amount)}</div>
              </div>
              <div style={{ background: cs.accent + "12", border: "1px solid " + cs.accent + "33", borderRadius: 6, padding: "6px 10px" }}>
                <div style={{ color: cs.accent }}>Paket Instalasi</div>
                <div style={{ color: cs.text, fontWeight: 700 }}>{fmt(inv.labor)}</div>
              </div>
              <div style={{ background: cs.surface, borderRadius: 6, padding: "6px 10px" }}>
                <div style={{ color: cs.muted }}>Omset AClean</div>
                <div style={{ color: cs.green, fontWeight: 700 }}>{fmt((inv.labor || 0) + (inv.material || 0))}</div>
              </div>
            </div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 6, marginBottom: 6, fontSize: 11 }}>
              <div style={{ background: inv.garansi_status === "GARANSI_DENGAN_MATERIAL" || inv.garansi_status === "GARANSI_AKTIF" ? cs.green + "10" : cs.surface, borderRadius: 6, padding: "6px 10px", border: inv.garansi_status === "GARANSI_DENGAN_MATERIAL" || inv.garansi_status === "GARANSI_AKTIF" ? "1px solid " + cs.green + "33" : "none" }}><div style={{ color: cs.muted }}>Jasa</div><div style={{ color: inv.garansi_status === "GARANSI_DENGAN_MATERIAL" || inv.garansi_status === "GARANSI_AKTIF" ? cs.green : cs.text, fontWeight: 700 }}>{inv.garansi_status === "GARANSI_DENGAN_MATERIAL" || inv.garansi_status === "GARANSI_AKTIF" ? "Rp 0 (Garansi)" : fmt(inv.labor)}</div></div>
              <div style={{ background: cs.surface, borderRadius: 6, padding: "6px 10px" }}><div style={{ color: cs.muted }}>Material</div><div style={{ color: cs.text, fontWeight: 700 }}>{fmt(inv.material)}</div></div>
            </div>
          )}
          {((inv.discount || 0) > 0 || inv.trade_in) && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(2,1fr)", gap: 6, marginBottom: 6, fontSize: 11 }}>
              {(inv.discount || 0) > 0 && (
                <div style={{ background: "#be123c18", borderRadius: 6, padding: "6px 10px", border: "1px solid #be123c33" }}>
                  <div style={{ color: cs.muted }}>
                    {(inv.member_discount || 0) > 0
                      ? `Diskon Member ${inv.member_discount === inv.discount ? "" : "(+manual)"}`
                      : "Discount"}
                  </div>
                  <div style={{ color: "#f43f5e", fontWeight: 700 }}>-{fmt(inv.discount)}</div>
                  {(inv.member_discount || 0) > 0 && (
                    <div style={{ fontSize: 9, color: "#f43f5e99", marginTop: 1 }}>Dari tier: -{fmt(inv.member_discount)}</div>
                  )}
                </div>
              )}
              {inv.trade_in && (inv.trade_in_amount || 0) > 0 && (
                <div style={{ background: "#be123c18", borderRadius: 6, padding: "6px 10px", border: "1px solid #be123c33" }}><div style={{ color: cs.muted }}>Trade-In AC</div><div style={{ color: "#f43f5e", fontWeight: 700 }}>-{fmt(inv.trade_in_amount)}</div></div>
              )}
            </div>
          )}
          <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "4px 20px", fontSize: 12, color: cs.muted, marginBottom: 12 }}>
            <span>👤 {inv.customer}</span><span>📱 {inv.phone}</span>
            <span>🔧 {inv.service} · {Array.isArray(inv.units) ? inv.units.length : (inv.units || 1)} unit</span>
            {inv.due && <span>⏰ Jatuh tempo: {inv.due}</span>}
          </div>
          {pendingProof && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: cs.yellow + "14", border: "1px solid " + cs.yellow + "55", borderRadius: 9, padding: "8px 10px", marginBottom: 12 }}>
              <a href={fotoSrc(pendingProof.image_url)} target="_blank" rel="noreferrer" title="Buka bukti WA untuk diperiksa">
                <img src={fotoSrc(pendingProof.image_url)} alt="Bukti WA menunggu verifikasi" loading="lazy" style={{ width: 42, height: 42, objectFit: "cover", borderRadius: 6 }} />
              </a>
              <div style={{ flex: 1, minWidth: 160, fontSize: 11, color: cs.text }}>
                <b style={{ color: cs.yellow }}>Bukti WA menunggu verifikasi{pendingProofs.length > 1 ? ` (${pendingProofs.length})` : ""}</b>
                <div>{pendingProof.amount ? fmt(Number(pendingProof.amount)) : "Nominal belum terbaca"} · {pendingProof.sender_name || inv.customer} · {(pendingProof.created_at || "").slice(0, 10)}</div>
              </div>
              <button onClick={() => currentUser?.role === "Owner"
                ? setAttachProofInv({ ...inv, initialSuggestionId: pendingProof.id })
                : setInvoiceSubTab("pending_ai")}
                style={{ background: cs.yellow + "22", color: cs.yellow, border: "1px solid " + cs.yellow + "66", borderRadius: 7, padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                Periksa & lampirkan
              </button>
            </div>
          )}
          {dismissedProof && (
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap", background: cs.red + "12", border: "1px solid " + cs.red + "55", borderRadius: 9, padding: "8px 10px", marginBottom: 12 }}>
              <a href={fotoSrc(dismissedProof.image_url)} target="_blank" rel="noreferrer" title="Buka bukti WA yang pernah diabaikan">
                <img src={fotoSrc(dismissedProof.image_url)} alt="Bukti WA pernah diabaikan" loading="lazy" style={{ width: 42, height: 42, objectFit: "cover", borderRadius: 6 }} />
              </a>
              <div style={{ flex: 1, minWidth: 160, fontSize: 11, color: cs.text }}>
                <b style={{ color: cs.red }}>Bukti WA pernah diabaikan · perlu tinjau ulang</b>
                <div>{dismissedProof.amount ? fmt(Number(dismissedProof.amount)) : "Nominal belum terbaca"} · {(dismissedProof.created_at || "").slice(0, 10)}</div>
              </div>
              {currentUser?.role === "Owner" && (
                <button onClick={() => setAttachProofInv({ ...inv, initialSuggestionId: dismissedProof.id })}
                  style={{ background: cs.red + "22", color: cs.red, border: "1px solid " + cs.red + "66", borderRadius: 7, padding: "6px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  Tinjau ulang
                </button>
              )}
            </div>
          )}
          {Number(inv.withheld_amount) > 0 && <div style={{ marginBottom: 10, padding: 10, border: `1px solid ${cs.yellow}`, borderRadius: 8, color: cs.text, fontSize: 12 }}>
            Kas diterima <b>{fmt(invoiceCashReceived(inv))}</b> + potongan PPh estimasi (nonkas) <b>{fmt(Number(inv.withheld_amount))}</b>.
            <div style={{ color: cs.yellow, marginTop: 4 }}>Bukti potong pajak belum diverifikasi. Lihat rincian di Catat Pembayaran. Koreksi/revert memerlukan pembalikan terverifikasi.</div>
          </div>}
          <div className="invoice-card-actions" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button onClick={() => { setSelectedInvoice(inv); setModalPDF(true); }} style={{ background: cs.accent + "22", border: "1px solid " + cs.accent + "44", color: cs.accent, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>👁 Preview</button>
            {/* Edit Material — khusus invoice AC unit sale (Owner only, kecuali CANCELLED) */}
            {inv.invoice_type === "ac_unit_sale" && currentUser?.role === "Owner" && inv.status !== "CANCELLED" && (
              <button onClick={async () => {
                setAddonModalInvId(inv.id);
                setAddonItems([]);
                setExistingAddons([]);
                setLoadingAddons(true);
                const { data } = await supabase.from("invoice_items").select("id,description,qty,unit_price,subtotal,item_type").eq("invoice_id", inv.id).eq("item_type", "addon");
                setExistingAddons(data || []);
                setLoadingAddons(false);
              }}
                style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                🔩 Edit Material
              </button>
            )}
            {/* Edit invoice (nama/alamat/nilai) — Owner & Admin, semua status non-PAID.
                NON ac_unit_sale. RLS invoices (migrasi 119) izinkan UPDATE Owner/Admin. */}
            {inv.invoice_type !== "ac_unit_sale" && inv.status !== "PAID" &&
              (currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
                <button onClick={() => {
                  setEditInvoiceData(inv); setEditInvoiceForm({ labor: inv.labor, material: inv.material, discount: (inv.voucher_id ? inv.voucher_manual_discount : inv.discount) || 0, trade_in: inv.trade_in || false, trade_in_amount: inv.trade_in_amount || 250000, pph23: inv.pph23 || false, pph23_rate: selectedPph23Rate(inv.labor, inv.pph23_amount), notes: "" }); const _allItems = parseMD(inv.materials_detail).map((m, idx) => ({ ...m, _idx: idx }));
                  // Split via kategori billing (bukan tebak-nama): LABOR/FEE → section jasa, sisanya → material
                  const _jasaItems = _allItems.filter(m => categoryOf(m) === LINE_CATEGORY.LABOR);
                  const _matItems = _allItems.filter(m => categoryOf(m) !== LINE_CATEGORY.LABOR);
                  setEditJasaItems(_jasaItems);
                  setEditInvoiceItems(_matItems); setModalEditInvoice(true);
                }}
                  style={{ background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>✏️ Edit Nilai</button>
              )}
            {/* FREE REPAIR APPROVAL — Special handling for zero-cost repairs */}
            {inv.status === "PENDING_APPROVAL" && inv.repair_gratis && (
              <div style={{ gridColumn: "1 / -1", padding: "10px 12px", background: cs.yellow + "15", border: "1px dashed " + cs.yellow + "44", borderRadius: 8, display: "grid", gap: 8 }}>
                <div style={{ fontSize: 11, color: cs.yellow, fontWeight: 700 }}>
                  🎁 {inv.repair_gratis === "gratis-garansi" ? "REPAIR GRATIS (Garansi Aktif)" : inv.repair_gratis === "gratis-customer" ? "REPAIR GRATIS (Arrangement)" : "REPAIR GRATIS"}
                </div>
                <div style={{ fontSize: 11, color: cs.muted }}>
                  Invoice Rp {fmt(inv.total)} untuk {inv.customer}.
                  {" "}
                  <b>Perlu disetujui Owner/Admin</b> sebelum dikirim ke customer atau dianggap PAID.
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button onClick={async () => {
                    if (!await showConfirm({
                      icon: "🎁", title: "Setuju Repair Gratis?",
                      message: `Setujui invoice ${inv.id} Repair Gratis (Rp 0) untuk ${inv.customer}?\n\nInvoice akan dicatat LUNAS. TIDAK ada WA yang dikirim ke customer.`,
                      confirmText: "Setuju & Catat Lunas"
                    })) return;

                    const paidAt = new Date().toISOString();
                    const { error: upErr } = await markInvoicePaid(supabase, inv.id, paidAt, auditUserName());
                    if (upErr) {
                      showNotif("❌ Gagal approve repair gratis: " + upErr.message);
                      return;
                    }
                    setInvoicesData(prev => prev.map(i => i.id === inv.id
                      ? { ...i, status: "PAID", paid_at: paidAt } : i));
                    setOrdersData(prev => prev.map(o => o.id === inv.job_id
                      ? { ...o, status: "PAID" } : o));
                    await updateOrderStatus(supabase, inv.job_id, "PAID", auditUserName());
                    addAgentLog("REPAIR_GRATIS_APPROVED",
                      `Invoice ${inv.id} (${inv.repair_gratis}) APPROVED & PAID oleh ${currentUser?.name}. Tidak ada WA terkirim.`,
                      "SUCCESS");
                    showNotif(`✅ Repair gratis disetujui dan dicatat LUNAS. Tidak dikirim ke customer.`);
                  }} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12, flex: 1 }}>✅ Setuju Gratis</button>
                  <button onClick={async () => {
                    if (!await showConfirm({
                      icon: "❌", title: "Tolak Repair Gratis?",
                      message: `Tolak invoice ${inv.id} repair gratis?\n\nInvoice akan dihapus dan laporan perlu diedit ulang.`,
                      confirmText: "Tolak & Hapus"
                    })) return;
                    const { error: delRgErr } = await deleteInvoice(supabase, inv.id, auditUserName(), "REPAIR_GRATIS_REJECTED");
                    if (delRgErr) { showNotif("❌ Gagal hapus invoice: " + delRgErr.message); return; }
                    setInvoicesData(prev => prev.filter(i => i.id !== inv.id));
                    if (inv.job_id) await updateOrderStatus(supabase, inv.job_id, "COMPLETED", auditUserName(), { invoice_id: null });
                    addAgentLog("REPAIR_GRATIS_REJECTED", `Invoice ${inv.id} repair gratis REJECTED oleh ${currentUser?.name}`, "WARNING");
                    showNotif(`❌ Repair gratis ditolak — laporan ${inv.job_id} kembali ke COMPLETED`);
                    // Navigate to laporan page for quick edit
                    setActiveMenu("laporan");
                    setTimeout(() => {
                      showNotif(`💡 Cari laporan Job ID: ${inv.job_id} di halaman Laporan untuk diedit ulang.`);
                    }, 1500);
                  }} style={{ background: cs.red + "22", border: "1px solid " + cs.red + "44", color: cs.red, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12, flex: 1 }}>❌ Tolak & Edit</button>
                </div>
              </div>
            )}

            {/* COMPLAIN GARANSI OVERRIDE — Owner/Admin override auto-detect */}
            {inv.status === "PENDING_APPROVAL" && (inv.service || "").startsWith("Complain") &&
              (currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
                <div style={{ gridColumn: "1 / -1", padding: "10px 12px", background: "#8b5cf615", border: "1px dashed #8b5cf644", borderRadius: 8, display: "grid", gap: 8 }}>
                  <div style={{ fontSize: 11, color: "#a78bfa", fontWeight: 700 }}>
                    🛡️ Status Garansi: {inv.garansi_status === "GARANSI_AKTIF" || inv.garansi_status === "GARANSI_DENGAN_MATERIAL"
                      ? <span style={{ color: cs.green }}>Dalam Garansi (auto-detect)</span>
                      : inv.garansi_status === "GARANSI_EXPIRED"
                        ? <span style={{ color: cs.yellow }}>Garansi Expired</span>
                        : <span style={{ color: cs.muted }}>Tidak Ada Garansi</span>}
                  </div>
                  <div style={{ fontSize: 11, color: cs.muted }}>
                    Mode tagihan saat ini:{" "}
                    <b style={{ color: inv.repair_gratis ? cs.green : cs.yellow }}>
                      {inv.repair_gratis ? "GRATIS" : "BERBAYAR"}
                    </b>. Override manual jika perlu sebelum approve.
                  </div>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button onClick={async () => {
                      if (!await showConfirm({
                        icon: "🎁", title: "Override → Gratis?",
                        message: `Ubah invoice ${inv.id} menjadi GRATIS (Rp 0) dan langsung LUNAS?\n\nTidak ada WA terkirim ke customer.`,
                        confirmText: "Override Gratis & Lunas"
                      })) return;
                      const paidAt = new Date().toISOString();
                      const upd = { total: 0, labor: 0, material: 0, discount: 0, trade_in: false, trade_in_amount: 0, garansi_status: "GARANSI_OVERRIDE_FREE", status: "PAID", paid_at: paidAt };
                      const { garansi_status: _gs1, ...updDB } = upd; // garansi_status tidak ada di DB
                      const { error } = await updateInvoice(supabase, inv.id, updDB, auditUserName());
                      if (error) { showNotif("❌ DB update gagal: " + error.message); return; }
                      setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...upd } : i));
                      setOrdersData(prev => prev.map(o => o.id === inv.job_id ? { ...o, status: "PAID" } : o));
                      if (inv.job_id) await updateOrderStatus(supabase, inv.job_id, "PAID", auditUserName());
                      addAgentLog("COMPLAIN_OVERRIDE_FREE", `Invoice ${inv.id} override GRATIS & LUNAS oleh ${currentUser?.name}`, "SUCCESS");
                      showNotif("✅ Invoice di-override GRATIS dan dicatat LUNAS");
                    }} style={{ flex: 1, background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>
                      Override: Gratis
                    </button>
                    <button disabled={!inv.repair_gratis} onClick={async () => {
                      if (!await showConfirm({
                        icon: "💰", title: "Override → Berbayar?",
                        message: `Ubah invoice ${inv.id} menjadi BERBAYAR?\n\nJika total sekarang Rp 0, silakan edit nilai dulu via tombol Edit Nilai.`,
                        confirmText: "Override Berbayar"
                      })) return;
                      const upd = { garansi_status: "GARANSI_OVERRIDE_PAID", status: "PENDING_APPROVAL", repair_gratis: null };
                      const { garansi_status: _gs2, ...updDB2 } = upd; // garansi_status tidak ada di DB
                      const { error } = await updateInvoice(supabase, inv.id, updDB2, auditUserName());
                      if (error) { showNotif("❌ DB update gagal: " + error.message); return; }
                      setInvoicesData(prev => prev.map(i => i.id === inv.id ? { ...i, ...upd } : i));
                      addAgentLog("COMPLAIN_OVERRIDE_PAID", `Invoice ${inv.id} di-override BERBAYAR oleh ${currentUser?.name}`, "INFO");
                      showNotif("✅ Invoice di-override menjadi BERBAYAR — edit nilai jika perlu sebelum approve");
                    }} style={{ flex: 1, background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "7px 12px", borderRadius: 8, cursor: inv.repair_gratis ? "pointer" : "not-allowed", fontWeight: 700, fontSize: 12, opacity: inv.repair_gratis ? 1 : 0.45 }}>
                      {inv.repair_gratis ? "Override: Berbayar" : "✓ Sudah Berbayar"}
                    </button>
                  </div>
                </div>
              )}
            {inv.status === "PENDING_APPROVAL" && !inv.repair_gratis && (
              <>
                <button onClick={async () => {
                  const c = quoCompare(inv);
                  if (c && c.over) {
                    const ok = await showConfirm({
                      title: "Selisih besar vs penawaran",
                      message: `Invoice ${fmt(c.invTotal)} berbeda ${c.diff > 0 ? "+" : ""}${fmt(c.diff)} (${c.diff > 0 ? "+" : ""}${Math.round(c.pct * 100)}%) dari penawaran ${fmt(c.quoTotal)}.\n\nTetap approve dengan nilai invoice ini?`,
                      confirmText: "Ya, Approve",
                    });
                    if (!ok) return;
                  }
                  approveInvoice(inv);
                }} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>✅ Approve</button>
                <span style={{ fontSize: 11, color: cs.accent, alignSelf: "center" }}>Belum dikirim ke customer</span>
              </>
            )}
            {/* Kirim Invoice PDF ke Customer — hanya setelah UNPAID (sudah approved) */}
            {inv.status === "UNPAID" && (
              <>
                <button onClick={() => { setSelectedInvoice(inv); setModalPDF(true); }} style={{ background: "#25D36622", border: "1px solid #25D36644", color: "#25D366", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>📤 Kirim ke Customer</button>
                {currentUser?.role === "Owner" && (
                <button onClick={() => setSettleReviewInv(inv)} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>💰 Tinjau & Tandai Lunas</button>
                )}
                <button onClick={() => payPanelInvId === inv.id ? setPayPanelInvId(null) : openPayPanel(inv)}
                  style={{ background: "#06b6d422", border: "1px solid #06b6d444", color: "#06b6d4", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                  {payPanelInvId === inv.id ? "✕ Tutup" : "💳 Catat Pembayaran"}
                </button>
                {(inv.invoice_type === "quotation_converted" || inv.invoice_type === "ac_unit_sale") && (
                  <button onClick={() => openPayPanel(inv)}
                    style={{ background: "#06b6d422", border: "1px solid #06b6d444", color: "#06b6d4", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                    💳 Catat DP
                  </button>
                )}
                <button onClick={() => invoiceReminderWA(inv)} style={{ background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>🔔 Reminder</button>
              </>
            )}
            {inv.status === "OVERDUE" && (
              <>
                <button onClick={() => { setSelectedInvoice(inv); setModalPDF(true); }} style={{ background: "#25D36622", border: "1px solid #25D36644", color: "#25D366", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 700, fontSize: 12 }}>📤 Kirim ke Customer</button>
                {currentUser?.role === "Owner" && (
                <button onClick={() => setSettleReviewInv(inv)} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>💰 Tinjau & Tandai Lunas</button>
                )}
                <button onClick={() => payPanelInvId === inv.id ? setPayPanelInvId(null) : openPayPanel(inv)}
                  style={{ background: "#06b6d422", border: "1px solid #06b6d444", color: "#06b6d4", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                  {payPanelInvId === inv.id ? "✕ Tutup" : "💳 Catat Pembayaran"}
                </button>
                <button onClick={() => invoiceReminderWA(inv)} style={{ background: cs.red + "22", border: "1px solid " + cs.red + "44", color: cs.red, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>⚠️ Reminder OVERDUE</button>
              </>
            )}
            {/* Partial payment panel — invoice DP / cicilan */}
            {inv.status === "PARTIAL_PAID" && (
              <>
                <div style={{ width: "100%", background: "#06b6d415", border: "1px dashed #06b6d444", borderRadius: 8, padding: "8px 12px", fontSize: 11 }}>
                  <span style={{ color: "#06b6d4", fontWeight: 700 }}>💳 Partial: {fmt(Number(inv.paid_amount) || 0)} terbayar</span>
                  <span style={{ color: cs.muted }}> · sisa {fmt(groupInvoiceBalance(inv))}</span>
                </div>
                {currentUser?.role === "Owner" && (
                <button onClick={() => setSettleReviewInv(inv)} style={{ background: cs.green + "22", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>💰 Tinjau & Lunasi Sisa</button>
                )}
                <button onClick={() => payPanelInvId === inv.id ? setPayPanelInvId(null) : openPayPanel(inv)}
                  style={{ background: "#06b6d422", border: "1px solid #06b6d444", color: "#06b6d4", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                  {payPanelInvId === inv.id ? "✕ Tutup" : "💳 Riwayat Bayar"}
                </button>
                {setGroupPaymentCtx && (currentUser?.role === "Owner" || currentUser?.role === "Admin") && (
                  <button onClick={() => {
                    const sameCust = invoicesData.filter(i => i.phone === inv.phone && INVOICE_UNPAID_STATUSES.includes(i.status));
                    // Tarik bukti bayar WA yang sudah ditangkap AI (payment_suggestions PENDING) utk phone ini
                    const sugg = groupPaymentProof(paymentSuggestions, inv.phone, sameCust.length ? sameCust : [inv]);
                    setGroupPaymentCtx({ phone: inv.phone, invoices: sameCust.length > 0 ? sameCust : [inv], suggestedAmount: 0, proofUrl: sugg?.image_url || null, method: "transfer", suggId: sugg?.id || null });
                  }} style={{ background: "#06b6d422", border: "1px solid #06b6d444", color: "#06b6d4", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontWeight: 600, fontSize: 12 }}>
                    💳 Group Payment
                  </button>
                )}
                <button onClick={() => invoiceReminderWA(inv)} style={{ background: cs.yellow + "22", border: "1px solid " + cs.yellow + "44", color: cs.yellow, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>🔔 Reminder</button>
              </>
            )}
            {/* Owner dapat menghapus invoice yang belum memiliki riwayat pembayaran.
                Database tetap memeriksa pembayaran dan relasi secara atomik. */}
            {currentUser?.role === "Owner" && (
              <button onClick={async () => {
                if (!await showConfirm({
                  icon: "🗑️", title: "Hapus Invoice?", danger: true,
                  message: `Hapus invoice ${inv.id}?\n\nInvoice akan dihapus dan tautan order dilepas. Invoice dengan riwayat pembayaran tidak dapat dihapus; catatan pembayaran tetap disimpan.`,
                  confirmText: "Hapus Permanen"
                })) return;
                const { data, error } = await deleteInvoice(supabase, inv.id, auditUserName(), "OWNER_HAPUS_MANUAL");
                if (error) { showNotif("❌ Gagal hapus invoice: " + error.message); return; }
                setInvoicesData(prev => prev.filter(i => i.id !== inv.id));
                if (Array.isArray(data?.orders)) {
                  const changed = new Map(data.orders.map(order => [order.id, order]));
                  setOrdersData(prev => prev.map(order => changed.has(order.id) ? { ...order, ...changed.get(order.id) } : order));
                }
                addAgentLog("INVOICE_DELETED", `Invoice ${inv.id} (${inv.customer}) dihapus oleh ${currentUser?.name}`, "WARNING");
                showNotif("🗑️ Invoice " + inv.id + " berhasil dihapus");
              }} style={{ background: cs.red + "18", border: "1px solid " + cs.red + "33", color: cs.red, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>🗑️ Hapus Invoice</button>
            )}
            {/* Revert PAID → Belum Bayar — Owner only, untuk koreksi nilai invoice lunas */}
            {currentUser?.role === "Owner" && inv.status === "PAID" && inv.invoice_type !== "ac_unit_sale" && revertInvoicePaid && (
              <button onClick={() => revertInvoicePaid(inv)}
                title="Kembalikan ke Belum Bayar agar nilai bisa dikoreksi"
                style={{ background: "#f9731622", border: "1px solid #f9731644", color: "#f97316", padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                ↩️ Revert
              </button>
            )}
            {/* Kirim Report Card manual — hanya Owner/Admin, laporan WAJIB sudah VERIFIED/APPROVED
                (paritas gate ScheduleView: laporan SUBMITTED = belum direview admin, jangan sampai
                terkirim ke customer sebelum kontrol/revisi) */}
            {inv.status !== "CANCELLED" &&
              (currentUser?.role === "Owner" || currentUser?.role === "Admin") &&
              inv.phone && ["VERIFIED", "APPROVED"].includes(laporanReports?.find(r => r.job_id === inv.job_id)?.status) && (
              <button onClick={async (e) => {
                const btn = e.currentTarget;
                btn.disabled = true;
                btn.textContent = "⏳ Mengirim...";
                try {
                  const laporan = laporanReports.find(r => r.job_id === inv.job_id);
                  const srUrl = await uploadServiceReportPDFForWA(laporan, inv);
                  if (srUrl) {
                    const srMsg = `📋 *Service Report Card* — ${inv.service || "Servis AC"} untuk ${inv.customer}\n\nDokumen ini berisi detail pengerjaan & dokumentasi foto teknisi.\n\nTerima kasih telah mempercayai AClean Service! 🙏`;
                    const result = await sendDocumentWA({
                      documentType: "report_card", ids: [laporan.id], phone: inv.phone, message: srMsg,
                      attachment: { url: srUrl, filename: `ServiceReport-${inv.job_id}.pdf` }, mode: "invoice_view",
                    });
                    if (result.ok) showNotif(`📋 Service Report Card terkirim ke ${inv.customer}`);
                    else showNotif(`⚠️ Service Report Card gagal dikirim ke ${inv.customer}`);
                  } else {
                    showNotif("⚠️ Gagal upload report card");
                  }
                } catch (err) {
                  showNotif("⚠️ Error: " + err.message);
                } finally {
                  if (btn) {
                    btn.disabled = false;
                    btn.textContent = "📋 Report Card";
                  }
                }
              }}
              title={(() => {
                const report = laporanReports?.find(r => r.job_id === inv.job_id);
                return report?.report_card_sent_at
                  ? `Terakhir dikirim ${new Date(report.report_card_sent_at).toLocaleString("id-ID")} oleh ${report.report_card_sent_by || "—"}${report.report_card_last_sent_method ? " via " + report.report_card_last_sent_method : ""}`
                  : "Kirim Service Report Card ke customer via WhatsApp";
              })()}
              style={{ background: "#0ea5e922", border: "1px solid #0ea5e944", color: "#38bdf8", padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                {(() => {
                  const report = laporanReports?.find(r => r.job_id === inv.job_id);
                  return report?.report_card_sent_at
                    ? `📨 ${report.report_card_sent_count || 1}x · Kirim Ulang RC`
                    : "📋 Report Card";
                })()}
              </button>
            )}
            {/* Bukti bayar — ada URL: tombol lihat. "verified-no-proof": dikonfirmasi manual. PAID tanpa bukti: warning */}
            {inv.status === "PAID" && inv.total > 0 && (
              ["verified-no-proof", "verified-manual-no-proof"].includes(inv.payment_proof_url) ? (
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#0ea5e918", border: "1px solid #0ea5e944", color: "#0ea5e9", padding: "7px 12px", borderRadius: 8, fontSize: 11, fontWeight: 700 }}>
                  {inv.paid_method === "cash" ? "✅ Cash dikonfirmasi" : "✅ Lunas tanpa bukti"}
                </span>
              ) : inv.payment_proof_url === "purged-90d" ? (
                <span title="File bukti bayar dihapus otomatis setelah 90 hari untuk hemat storage. Invoice tetap lunas." style={{ display: "inline-flex", alignItems: "center", gap: 5, background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, padding: "7px 12px", borderRadius: 8, fontSize: 11, fontWeight: 700 }}>
                  🗑️ Bukti diarsip (90 hari)
                </span>
              ) : inv.payment_proof_url ? (
                <button
                  onClick={() => window.open(inv.payment_proof_url.startsWith("/api/") ? window.location.origin + inv.payment_proof_url : inv.payment_proof_url, "_blank")}
                  style={{ background: "#22c55e22", border: "1px solid #22c55e44", color: "#22c55e", padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}
                >📷 Bukti Bayar ✓</button>
              ) : currentUser?.role === "Owner" ? (
                <button
                  disabled={confirmingCash || confirmingNoProof}
                  onClick={() => acknowledgeWithoutProof("no_proof", [inv])}
                  title="Invoice sudah PAID — sahkan bahwa bukti pembayaran memang tidak tersedia"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#f43f5e18", border: "1px solid #f43f5e66", color: "#f43f5e", padding: "7px 12px", borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  ⚠️ Lunas Tanpa Bukti
                </button>
              ) : currentUser?.role === "Admin" ? (
                <span title="Belum ada bukti bayar" style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "#f43f5e18", border: "1px solid #f43f5e44", color: "#f43f5e", padding: "7px 12px", borderRadius: 8, fontSize: 11, fontWeight: 700 }}>
                  ⚠️ Tanpa Bukti
                </span>
              ) : null
            )}
            {/* Lampirkan bukti bayar manual — Owner, invoice tanpa bukti (bisa lintas-nomor / email) */}
            {currentUser?.role === "Owner" && inv.total > 0 &&
              (inv.status === "PARTIAL_PAID" || !inv.payment_proof_url || ["verified-no-proof", "verified-manual-no-proof"].includes(inv.payment_proof_url)) &&
              !["CANCELLED", "PENDING_APPROVAL"].includes(inv.status) && (
              <button onClick={() => setAttachProofInv({ ...inv, alternateProof: !!(pendingProof || dismissedProof) })}
                title={pendingProof || dismissedProof ? "Cari bukti lain dari WA, tempel URL, atau upload jika bukti yang disarankan bukan pembayaran invoice ini" : "Lampirkan bukti bayar manual dari WA, URL, atau upload"}
                style={{ background: "#0ea5e922", border: "1px solid #0ea5e944", color: "#38bdf8", padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                {pendingProof || dismissedProof ? "🔗 Bukti Lain / Upload" : "🔗 Lampirkan Bukti"}
              </button>
            )}
            <button
              onClick={() => setAuditModal({ tableName: "invoices", rowId: inv.id })}
              style={{ background: cs.surface, border: "1px solid " + cs.border, color: cs.muted, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}
            >📜 Riwayat Status</button>
            {inv.status === "PAID" && <button onClick={() => payPanelInvId === inv.id ? setPayPanelInvId(null) : openPayPanel(inv)}
              style={{ background: cs.green + "18", border: "1px solid " + cs.green + "44", color: cs.green, padding: "7px 14px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
              {payPanelInvId === inv.id ? "✕ Tutup Riwayat Bayar" : "💳 Riwayat Bayar"}
            </button>}
          </div>

          {/* ── Multi-Payment Panel ── */}
          {payPanelInvId === inv.id && (
            <div style={{ borderTop: "1px solid #06b6d433", background: "#06b6d408", padding: "14px 18px" }}>
              <div style={{ fontWeight: 700, fontSize: 13, color: "#06b6d4", marginBottom: 10 }}>💳 Riwayat Pembayaran — {inv.id}</div>
              {/* Progress bar */}
              <div style={{ marginBottom: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, marginBottom: 4 }}>
                  <span style={{ color: cs.muted }}>Terbayar: <b style={{ color: cs.text }}>{fmt(Number(inv.paid_amount) || 0)}</b></span>
                  <span style={{ color: cs.muted }}>Total: <b style={{ color: cs.text }}>{fmt(inv.total)}</b></span>
                </div>
                <div style={{ height: 8, background: cs.surface, borderRadius: 99, overflow: "hidden" }}>
                  <div style={{ height: "100%", borderRadius: 99, background: inv.total > 0 && (Number(inv.paid_amount) || 0) >= inv.total ? cs.green : "#06b6d4",
                    width: inv.total > 0 ? Math.min(100, Math.round(((Number(inv.paid_amount) || 0) / inv.total) * 100)) + "%" : "0%" }} />
                </div>
              </div>
              {/* History list */}
              {payLoading ? (
                <div style={{ fontSize: 12, color: cs.muted, padding: "8px 0" }}>⏳ Memuat riwayat...</div>
              ) : payHistory.length === 0 ? (
                <div style={{ fontSize: 12, color: cs.muted, fontStyle: "italic", padding: "4px 0 8px" }}>Belum ada pembayaran tercatat.</div>
              ) : (
                <div style={{ display: "grid", gap: 4, marginBottom: 10 }}>
                  {payHistory.map((p, pi) => (
                    <div key={p.id || pi} style={{ display: "grid", gridTemplateColumns: "auto 1fr auto auto", gap: 8, alignItems: "center", fontSize: 12, background: cs.card, borderRadius: 7, padding: "7px 10px" }}>
                      <span style={{ fontSize: 16 }}>{p.method === "cash" ? "💵" : p.method === "qris" ? "📱" : "🏦"}</span>
                      <div>
                        <div style={{ fontWeight: 600, color: cs.text }}>{fmt(p.amount)}{Number(p.withheld_amount) > 0 ? " kas" : ""}</div>
                        {Number(p.withheld_amount) > 0 && <div style={{ color: cs.yellow }}>+ {fmt(p.withheld_amount)} potongan PPh estimasi · nonkas · belum bukti potong</div>}
                        {p.combined_transfer_detail?.kind === 'AC_UNIT_PLUS_INSTALLATION' && <div style={{ color: cs.yellow }}>
                          Bukti transfer {fmt(p.combined_transfer_detail.transfer_amount)} · dialokasikan {fmt(p.combined_transfer_detail.allocated_amount)} · kelebihan belum dialokasikan {fmt(p.combined_transfer_detail.unallocated_amount)}
                        </div>}
                        <div style={{ fontSize: 10, color: cs.muted }}>{p.paid_at} · {p.method} {p.notes ? "· " + p.notes : ""}</div>
                      </div>
                      <div style={{ fontSize: 10, color: cs.muted }}>{p.recorded_by_name || "—"}</div>
                      <span style={{ fontSize: 10, background: cs.green + "22", color: cs.green, padding: "2px 7px", borderRadius: 99, fontWeight: 700 }}>
                        #{pi + 1}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {!!payProofs.length && <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: cs.text }}>Bukti pembayaran terverifikasi ({payProofs.length})</div>
                {payProofs.map((proof, index) => <div key={proof.id} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, background: cs.card, borderRadius: 7, padding: "7px 10px", fontSize: 11 }}>
                  <span style={{ color: cs.text }}>#{index + 1} · Nominal AI {fmt(proof.amount)} · {proof.transfer_date || (proof.created_at || "").slice(0, 10)} · {proof.sender_name || "WA"}</span>
                  <a href={fotoSrc(proof.image_url)} target="_blank" rel="noreferrer" style={{ color: cs.accent, whiteSpace: "nowrap" }}>Buka bukti ↗</a>
                </div>)}
              </div>}
              {payProofError && <div role="alert" style={{ color: cs.yellow, fontSize: 11, marginBottom: 8 }}>{payProofError}</div>}
              {/* Form tambah bayar baru */}
              {INVOICE_UNPAID_STATUSES.includes(inv.status) && (
                <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "12px 14px" }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: cs.text, marginBottom: 8 }}>+ Tambah Pembayaran</div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 8 }}>
                    <div>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 3 }}>Jumlah (Rp) *</div>
                      <input type="number" min="1" value={payForm.amount} onChange={e => setPayForm(f => ({ ...f, amount: e.target.value }))}
                        placeholder={fmt(inv.remaining_amount ?? inv.total)}
                        style={{ width: "100%", background: cs.surface, border: "1px solid #06b6d444", borderRadius: 7, padding: "7px 10px", color: cs.text, fontSize: 13, outline: "none", boxSizing: "border-box" }} />
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 3 }}>Metode</div>
                      <select value={payForm.method} onChange={e => setPayForm(f => ({ ...f, method: e.target.value }))}
                        style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 7, padding: "7px 10px", color: cs.text, fontSize: 12, outline: "none" }}>
                        <option value="transfer">Transfer Bank</option>
                        <option value="cash">Cash</option>
                        <option value="qris">QRIS</option>
                        <option value="lainnya">Lainnya</option>
                      </select>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 3 }}>Tanggal Bayar</div>
                      <input type="date" value={payForm.paid_at} onChange={e => setPayForm(f => ({ ...f, paid_at: e.target.value }))}
                        style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 7, padding: "7px 10px", color: cs.text, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
                    </div>
                    <div>
                      <div style={{ fontSize: 10, color: cs.muted, marginBottom: 3 }}>Catatan (opsional)</div>
                      <input value={payForm.notes} onChange={e => setPayForm(f => ({ ...f, notes: e.target.value }))}
                        placeholder="DP pertama, cicilan, dll..."
                        style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 7, padding: "7px 10px", color: cs.text, fontSize: 12, outline: "none", boxSizing: "border-box" }} />
                    </div>
                  </div>
                  {payForm.amount && Number(payForm.amount) > 0 && (
                    <div style={{ fontSize: 11, color: cs.muted, marginBottom: 8 }}>
                      Sisa setelah bayar: <b style={{ color: Number(payForm.amount) >= (inv.remaining_amount ?? inv.total) ? cs.green : "#06b6d4" }}>
                        {fmt(Math.max(0, (inv.remaining_amount ?? inv.total) - Number(payForm.amount)))}
                      </b>
                      {Number(payForm.amount) >= (inv.remaining_amount ?? inv.total) && " (LUNAS ✅)"}
                    </div>
                  )}
                  <button onClick={() => savePayment(inv)} disabled={paySaving}
                    style={{ width: "100%", background: "#06b6d4", border: "none", color: "#0a0f1e", borderRadius: 9, padding: "10px", fontWeight: 800, fontSize: 13, cursor: "pointer", opacity: paySaving ? 0.7 : 1 }}>
                    {paySaving ? "⏳ Menyimpan..." : "✅ Simpan Pembayaran"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        );
      })}
    </div>
    {/* Pagination Invoice */}
    {totPgI > 1 && (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, padding: "10px 0" }}>
        <button onClick={() => setInvoicePage(p => Math.max(1, p - 1))} disabled={curPgI === 1}
          style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgI === 1 ? cs.surface : cs.card, color: curPgI === 1 ? cs.muted : cs.text, cursor: curPgI === 1 ? "not-allowed" : "pointer", fontSize: 12 }}>← Prev</button>
        <span style={{ fontSize: 12, color: cs.text }}>Hal {curPgI}/{totPgI}</span>
        <button onClick={() => setInvoicePage(p => Math.min(totPgI, p + 1))} disabled={curPgI === totPgI}
          style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid " + cs.border, background: curPgI === totPgI ? cs.surface : cs.card, color: curPgI === totPgI ? cs.muted : cs.text, cursor: curPgI === totPgI ? "not-allowed" : "pointer", fontSize: 12 }}>Next →</button>
        <span style={{ fontSize: 11, color: cs.muted }}>{filteredInv.length} invoice</span>
      </div>
    )}

    {/* ── Modal Edit Material AC Unit ── */}
    {addonModalInv && (
      <div style={{ position: "fixed", inset: 0, background: "#000c", zIndex: 500, display: "flex", alignItems: "center", justifyContent: "center", padding: 12 }}
        onClick={e => { if (e.target === e.currentTarget) { setAddonModalInvId(null); setAddonItems([]); } }}>
        <div style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 16, width: "100%", maxWidth: 560, maxHeight: "88vh", overflowY: "auto", padding: "18px 20px", boxSizing: "border-box" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 16 }}>
            <div>
              <div style={{ fontWeight: 800, fontSize: 15, color: cs.text }}>🔩 Edit Material</div>
              <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>{addonModalInv.id} · {addonModalInv.customer}</div>
            </div>
            <button onClick={() => { setAddonModalInvId(null); setAddonItems([]); }}
              style={{ background: "none", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer" }}>×</button>
          </div>

          {/* Info ringkas invoice */}
          <div style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 3 }}>
              <span style={{ color: cs.muted }}>Total saat ini</span>
              <span style={{ fontWeight: 700, color: cs.text, fontFamily: "monospace" }}>{fmt(addonModalInv.total)}</span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span style={{ color: cs.muted }}>Material tersimpan</span>
              <span style={{ color: cs.green, fontFamily: "monospace" }}>{fmt(addonModalInv.material)}</span>
            </div>
          </div>

          {/* Existing addons — edit qty / delete */}
          {(loadingAddons || existingAddons.length > 0) && (
            <div style={{ marginBottom: 14 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted, marginBottom: 6 }}>MATERIAL TERSIMPAN</div>
              {loadingAddons ? (
                <div style={{ fontSize: 11, color: cs.muted, padding: "8px 0" }}>Memuat...</div>
              ) : existingAddons.map((a, ai) => (
                <div key={a.id || ai} style={{ background: cs.card, borderRadius: 8, padding: "8px 12px", marginBottom: 5 }}>
                  <div style={{ fontSize: 12, color: cs.text, fontWeight: 600, marginBottom: 5 }}>{a.description}</div>
                  <div style={{ display: "grid", gridTemplateColumns: "80px 1fr 32px", gap: 6, alignItems: "center" }}>
                    <input type="number" min="1" step="1" value={a.qty}
                      onChange={async e => {
                        const newQty = parseInt(e.target.value, 10) || 0;
                        if (newQty <= 0) return;
                        const { error } = await supabase.from("invoice_items").update({ qty: newQty }).eq("id", a.id);
                        if (error) { showNotif("❌ Gagal update: " + error.message); return; }
                        setExistingAddons(prev => prev.map(x => x.id === a.id ? { ...x, qty: newQty } : x));
                        await recalcInvoiceFromItems(addonModalInv.id);
                      }}
                      style={{ background: cs.surface, border: "1px solid " + cs.border, borderRadius: 6, padding: "5px 8px", color: cs.text, fontSize: 12, textAlign: "center", boxSizing: "border-box" }} />
                    <div style={{ fontSize: 11, color: cs.muted }}>× {fmt(a.unit_price)} = <span style={{ color: cs.green, fontWeight: 700 }}>{fmt(a.qty * a.unit_price)}</span></div>
                    <button onClick={() => handleDeleteAddon(a)}
                      style={{ background: "#ef444415", border: "1px solid #ef444433", color: "#ef4444", borderRadius: 6, padding: "5px 8px", cursor: "pointer", fontSize: 14, fontWeight: 700 }}>×</button>
                  </div>
                </div>
              ))}
              <div style={{ borderTop: "1px solid " + cs.border, marginTop: 10, paddingTop: 6, display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                <span style={{ color: cs.muted }}>Total material tersimpan</span>
                <span style={{ fontWeight: 700, color: cs.green, fontFamily: "monospace" }}>{fmt(existingAddons.reduce((s, a) => s + a.qty * a.unit_price, 0))}</span>
              </div>
            </div>
          )}

          <div style={{ fontSize: 11, fontWeight: 700, color: cs.muted, marginBottom: 6 }}>TAMBAH MATERIAL BARU</div>
          {/* Item list — dropdown dari price list */}
          <div style={{ display: "grid", gap: 8, marginBottom: 12 }}>
            {addonItems.map((a, ai) => (
              <div key={a._id} style={{ background: cs.card, borderRadius: 10, padding: "10px 12px", display: "grid", gap: 6 }}>
                {/* Baris 1: dropdown item full width */}
                <select
                  value={a.nama}
                  onChange={e => {
                    const picked = addonPriceOptions.find(p => p.nama === e.target.value);
                    setAddonItems(prev => prev.map((x, xi) => xi === ai
                      ? { ...x, nama: e.target.value, harga: picked?.harga || x.harga, satuan: picked?.satuan || x.satuan }
                      : x));
                  }}
                  style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 7, padding: "8px 10px", color: a.nama ? cs.text : cs.muted, fontSize: 12, boxSizing: "border-box" }}>
                  <option value="">— Pilih item dari price list —</option>
                  {["Install", "Material", "Repair", "Cleaning", "Complain"].map(svc => {
                    const items = addonPriceOptions.filter(p => p.service === svc);
                    if (items.length === 0) return null;
                    return (
                      <optgroup key={svc} label={"── " + svc + " ──"}>
                        {items.map((p, pi) => (
                          <option key={pi} value={p.nama}>{p.nama} ({p.satuan}){p.harga > 0 ? "  •  Rp " + p.harga.toLocaleString("id-ID") : ""}</option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
                {/* Baris 2: qty + satuan + harga + hapus */}
                <div style={{ display: "grid", gridTemplateColumns: "70px 50px 1fr 32px", gap: 6, alignItems: "center" }}>
                  <div>
                    <div style={{ fontSize: 9, color: cs.muted, marginBottom: 2 }}>QTY</div>
                    <input type="number" min="1" step="1" value={a.qty}
                      onChange={e => setAddonItems(p => p.map((x, xi) => xi === ai ? { ...x, qty: parseInt(e.target.value, 10) || 0 } : x))}
                      style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 6, padding: "6px 6px", color: cs.text, fontSize: 12, textAlign: "center", boxSizing: "border-box" }} />
                  </div>
                  <div style={{ fontSize: 10, color: cs.muted, paddingTop: 14, textAlign: "center" }}>{a.satuan || "Unit"}</div>
                  <div>
                    <div style={{ fontSize: 9, color: cs.muted, marginBottom: 2 }}>HARGA/SAT (Rp)</div>
                    <input type="number" min="0" step="1000" value={a.harga || ""}
                      onChange={e => setAddonItems(p => p.map((x, xi) => xi === ai ? { ...x, harga: parseInt(e.target.value) || 0 } : x))}
                      placeholder="0"
                      style={{ width: "100%", background: cs.surface, border: "1px solid " + cs.border, borderRadius: 6, padding: "6px 8px", color: cs.green, fontSize: 12, fontFamily: "monospace", textAlign: "right", boxSizing: "border-box" }} />
                  </div>
                  <button onClick={() => setAddonItems(p => p.filter((_, xi) => xi !== ai))}
                    style={{ background: "#ef444415", border: "none", color: "#ef4444", borderRadius: 6, padding: "6px", cursor: "pointer", fontSize: 14, marginTop: 14 }}>×</button>
                </div>
                {/* Subtotal per baris */}
                {a.qty > 0 && a.harga > 0 && (
                  <div style={{ textAlign: "right", fontSize: 11, color: cs.muted }}>
                    Subtotal: <span style={{ fontWeight: 700, color: cs.green, fontFamily: "monospace" }}>{fmt(a.qty * a.harga)}</span>
                  </div>
                )}
              </div>
            ))}
            <button onClick={() => setAddonItems(p => [...p, { _id: Date.now(), nama: "", qty: 1, harga: 0 }])}
              style={{ padding: "10px", borderRadius: 8, background: cs.card, border: "1px dashed " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 12 }}>
              + Tambah Baris
            </button>
          </div>

          {/* Total material baru */}
          {addonItems.some(a => a.qty > 0 && a.harga > 0) && (
            <div style={{ background: cs.green + "12", border: "1px solid " + cs.green + "33", borderRadius: 8, padding: "10px 14px", marginBottom: 14, display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span style={{ color: cs.muted }}>Total material baru</span>
              <span style={{ fontWeight: 800, color: cs.green, fontFamily: "monospace" }}>
                + {fmt(addonItems.reduce((s, a) => s + (a.qty * a.harga || 0), 0))}
              </span>
            </div>
          )}

          <div style={{ display: "flex", gap: 8 }}>
            <button onClick={() => { setAddonModalInvId(null); setAddonItems([]); }} disabled={savingAddon}
              style={{ flex: 1, padding: "11px", borderRadius: 10, background: cs.card, border: "1px solid " + cs.border, color: cs.muted, cursor: "pointer", fontSize: 13 }}>Batal</button>
            <button onClick={handleSaveAddon} disabled={savingAddon}
              style={{ flex: 2, padding: "11px", borderRadius: 10, background: savingAddon ? cs.border : cs.green, border: "none", color: "#fff", fontWeight: 700, cursor: savingAddon ? "not-allowed" : "pointer", fontSize: 13 }}>
              {savingAddon ? "Menyimpan..." : "✅ Simpan Material"}
            </button>
          </div>
        </div>
      </div>
    )}

    {showAcUnitModal && (
      <AcUnitInvoiceModal
        onClose={() => setShowAcUnitModal(false)}
        supabase={supabase}
        customersData={customersData || []}
        ordersData={ordersData || []}
        setOrdersData={setOrdersData}
        showNotif={showNotif}
        setInvoicesData={setInvoicesData}
        getLocalDate={getLocalDate}
        priceListData={priceListData || []}
      />
    )}

    {/* ── Modal Picker: pilih customer untuk Mode Gabung ── */}
    {mergeStage === "picker" && (
      <div onClick={exitMergeMode}
        style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)", zIndex: 100, display: "flex", alignItems: "center", justifyContent: "center", padding: 16 }}>
        <div onClick={(e) => e.stopPropagation()}
          style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 14, padding: 0, maxWidth: 560, width: "100%", maxHeight: "85vh", overflow: "hidden", display: "flex", flexDirection: "column" }}>
          <div style={{ padding: "16px 20px", borderBottom: "1px solid " + cs.border, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 800, color: cs.text }}>🗂️ Pilih Customer untuk Digabung</div>
              <div style={{ fontSize: 12, color: cs.muted, marginTop: 2 }}>{mergeCandidates.length} customer punya 2+ invoice belum lunas (max {MERGE_MAX} invoice per gabungan)</div>
            </div>
            <button onClick={exitMergeMode} style={{ background: "transparent", border: "none", color: cs.muted, fontSize: 22, cursor: "pointer", padding: 4 }}>✕</button>
          </div>
          <div style={{ overflowY: "auto", padding: "8px 12px" }}>
            {mergeCandidates.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: cs.muted }}>
                Tidak ada customer dengan lebih dari 1 invoice.
              </div>
            ) : (
              mergeCandidates.map(g => {
                // Cek apakah ada invoice yang baru di-kirim < 24 jam (tanda over-spam)
                const recentSent = g.invoices.some(i => {
                  if (!i.wa_last_sent_at) return false;
                  return (Date.now() - new Date(i.wa_last_sent_at).getTime()) < 24 * 3600 * 1000;
                });
                return (
                <button key={g.phone}
                  onClick={() => {
                    setMergePhone(g.phone);
                    setMergeStage("select");
                    setMergeSelectedIds([]);
                    setInvoicePage(1);
                  }}
                  style={{
                    width: "100%", textAlign: "left",
                    background: cs.surface, border: "1px solid " + cs.border, borderRadius: 10,
                    padding: "12px 14px", marginBottom: 8, cursor: "pointer",
                    display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10,
                    transition: "all 0.15s",
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = cs.accent + "18"; e.currentTarget.style.borderColor = cs.accent + "66"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = cs.surface; e.currentTarget.style.borderColor = cs.border; }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: cs.text, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", display: "flex", alignItems: "center", gap: 6 }}>
                      {g.customer}
                      {recentSent && (
                        <span title="Sudah dikirim < 24 jam lalu — jangan over-spam"
                          style={{ fontSize: 9, padding: "1px 6px", borderRadius: 99, background: "#f59e0b22", color: "#f59e0b", border: "1px solid #f59e0b66", fontWeight: 700 }}>
                          ⏰ baru kirim
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11, color: cs.muted, marginTop: 2 }}>
                      📱 {g.phone} · {g.invoices.length} invoice
                      {g.sisaAll > 0 && <span style={{ color: "#f43f5e", marginLeft: 8 }}>· Sisa {fmt(g.sisaAll)}</span>}
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div style={{ fontSize: 13, fontWeight: 800, color: cs.text }}>{fmt(g.totalAll)}</div>
                    <div style={{ fontSize: 10, color: cs.accent, marginTop: 2 }}>Pilih →</div>
                  </div>
                </button>
                );
              })
            )}
          </div>
        </div>
      </div>
    )}

    {/* ── Floating Action Bar: Gabung & Kirim ── */}
    {mergeMode && mergeSelectedIds.length > 0 && (
      <div style={{
        position: "fixed",
        bottom: isMobile ? 12 : 24,
        left: "50%",
        transform: "translateX(-50%)",
        zIndex: 50,
        background: cs.card,
        border: "1px solid " + cs.accent + "66",
        boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
        borderRadius: 14,
        padding: "10px 16px",
        display: "flex",
        alignItems: "center",
        gap: 14,
        flexWrap: "wrap",
        maxWidth: "92vw",
      }}>
        <div style={{ fontSize: 12, color: cs.text }}>
          <b style={{ color: cs.accent }}>{mergeSelectedIds.length} invoice dipilih</b>
          {mergeSelectedInvs.length > 0 && (
            <span style={{ marginLeft: 8, color: cs.muted }}>
              · Total {fmt(mergeSelectedInvs.reduce((s, i) => s + (Number(i.total) || 0), 0))}
            </span>
          )}
        </div>
        <button onClick={handlePreviewMerged}
          disabled={mergePreviewing || mergeSending || mergeSelectedIds.length < 2}
          style={{
            background: (mergePreviewing || mergeSending || mergeSelectedIds.length < 2) ? cs.muted + "33" : cs.accent + "22",
            border: "1px solid " + cs.accent + ((mergePreviewing || mergeSending || mergeSelectedIds.length < 2) ? "33" : "66"),
            color: (mergePreviewing || mergeSending || mergeSelectedIds.length < 2) ? cs.muted : cs.accent,
            padding: "8px 14px", borderRadius: 9,
            cursor: (mergePreviewing || mergeSending || mergeSelectedIds.length < 2) ? "not-allowed" : "pointer",
            fontWeight: 700, fontSize: 12,
          }}
          title="Buka PDF gabungan di tab baru untuk cek isi sebelum kirim">
          {mergePreviewing ? "⏳" : "👁 Preview"}
        </button>
        <button onClick={handleApproveMerged}
          disabled={mergeApproving || mergeSending || mergePreviewing || mergeSelectedIds.length < 2 || allMergeAlreadyApproved}
          style={{
            background: (mergeApproving || mergeSending || mergePreviewing || mergeSelectedIds.length < 2 || allMergeAlreadyApproved) ? cs.muted + "22" : "#22c55e22",
            border: "1px solid " + ((mergeApproving || mergeSending || mergePreviewing || mergeSelectedIds.length < 2 || allMergeAlreadyApproved) ? cs.muted + "33" : "#22c55e66"),
            color: (mergeApproving || mergeSending || mergePreviewing || mergeSelectedIds.length < 2 || allMergeAlreadyApproved) ? cs.muted : "#4ade80",
            padding: "8px 14px", borderRadius: 9,
            cursor: (mergeApproving || mergeSending || mergePreviewing || mergeSelectedIds.length < 2 || allMergeAlreadyApproved) ? "not-allowed" : "pointer",
            fontWeight: 700, fontSize: 12,
          }}
          title={allMergeAlreadyApproved ? "Semua sudah di-approve — langsung klik Gabung & Kirim" : "Approve semua invoice yang dipilih ke UNPAID tanpa kirim WA"}>
          {mergeApproving ? "⏳ Approving..." : allMergeAlreadyApproved ? "✓ Sudah Approved" : `✅ Approve & Simpan (${mergeSelectedIds.length})`}
        </button>
        <button onClick={handleConsolidateInvoice}
          disabled={mergeConsolidating || mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2 || !allMergeAlreadyApproved}
          title={allMergeAlreadyApproved ? "Buat 1 invoice baru gabungan di database — invoice asli di-cancel" : "Approve dulu semua invoice sebelum konsolidasi"}
          style={{
            background: (!allMergeAlreadyApproved || mergeConsolidating || mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? cs.muted + "22" : "#f59e0b22",
            border: "1px solid " + ((!allMergeAlreadyApproved || mergeConsolidating || mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? cs.muted + "33" : "#f59e0b66"),
            color: (!allMergeAlreadyApproved || mergeConsolidating || mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? cs.muted : "#f59e0b",
            padding: "8px 14px", borderRadius: 9,
            cursor: (!allMergeAlreadyApproved || mergeConsolidating || mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? "not-allowed" : "pointer",
            fontWeight: 700, fontSize: 12,
          }}>
          {mergeConsolidating ? "⏳ Membuat..." : `💾 Simpan Jadi 1 Invoice`}
        </button>
        <button onClick={() => handleSendMerged()}
          disabled={mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2}
          style={{
            background: (mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? cs.muted + "44" : "#25D366",
            border: "none",
            color: (mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? cs.muted : "#fff",
            padding: "8px 18px", borderRadius: 9,
            cursor: (mergeSending || mergePreviewing || mergeApproving || mergeSelectedIds.length < 2) ? "not-allowed" : "pointer",
            fontWeight: 700, fontSize: 12,
          }}>
          {mergeSending ? "⏳ Mengirim..." : `📨 Gabung & Kirim (${mergeSelectedIds.length})`}
        </button>
        <button onClick={exitMergeMode}
          style={{ background: "transparent", border: "1px solid " + cs.muted + "55", color: cs.muted, padding: "7px 12px", borderRadius: 8, cursor: "pointer", fontSize: 12 }}>
          ✕ Batal
        </button>
      </div>
    )}
    </>}
  </div>
);
}

// ── Voucher Admin Tab ──────────────────────────────────────────────────────────
function VoucherAdminTab({ voucherError, voucherPage, voucherList, voucherStats, voucherFilter, setVoucherFilter, voucherSearch, setVoucherSearch, voucherLoading, loadVouchers, apiHeaders, showNotif, fmt }) {
  const [cancellingId, setCancellingId] = useState(null);

  const handleCancel = async (v) => {
    if (!window.confirm(`Batalkan voucher ${v.code} milik ${v.customer_name}?`)) return;
    setCancellingId(v.id);
    try {
      const hdrs = await apiHeaders();
      const r = await fetch("/api/cancel-voucher", { method: "POST", headers: hdrs, body: JSON.stringify({ id: v.id }) });
      const result=await r.json();
      if (r.ok && result.ok) {
        showNotif(`✅ Voucher ${v.code} dibatalkan`);
        loadVouchers(voucherFilter, voucherSearch);
      } else showNotif(result.error || "❌ Gagal membatalkan voucher", "error");
    } catch { showNotif("❌ Gagal membatalkan voucher", "error"); }
    finally { setCancellingId(null); }
  };

  const today = localDateWIB();
  const getVoucherStatus = (v) => {
    if (v.claimed_at) return { label: "Diklaim", color: "#22c55e", bg: "#f0fdf4" };
    if (!v.is_valid)  return { label: "Dibatalkan", color: "#94a3b8", bg: "#f1f5f9" };
    if (v.expires_at && v.expires_at < today) return { label: "Expired", color: "#f87171", bg: "#fef2f2" };
    return { label: "Aktif", color: "#0ea5e9", bg: "#f0f9ff" };
  };

  const typeLabel = (v) => v.type === "discount_pct" ? `Diskon ${v.value}%`
    : v.type === "free_unit" ? `${v.value} Unit Gratis` : v.type;

  return (
    <fieldset disabled={cancellingId !== null} style={{ display: "grid", gap: 14, border:0, padding:0, margin:0, minWidth:0 }}>
      {/* Stats */}
      {voucherStats && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(90px, 1fr))", gap: 8 }}>
          {[
            { label: "Total", val: voucherStats.total, color: cs.text },
            { label: "Aktif", val: voucherStats.active, color: "#0ea5e9" },
            { label: "Diklaim", val: voucherStats.claimed, color: "#22c55e" },
            { label: "Expired", val: voucherStats.expired, color: "#f87171" },
            { label: "Dibatalkan", val: voucherStats.cancelled, color: cs.muted },
          ].map(s => (
            <div key={s.label} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 12px", textAlign: "center" }}>
              <div style={{ fontSize: 20, fontWeight: 800, color: s.color }}>{s.val}</div>
              <div style={{ fontSize: 11, color: cs.muted }}>{s.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filter + Search */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <div style={{ display: "flex", gap: 4, flexWrap:"wrap" }}>
          {["active","claimed","expired","cancelled","all"].map(f => (
            <button key={f} onClick={() => { setVoucherFilter(f); loadVouchers(f, voucherSearch); }}
              style={{ padding: "6px 14px", borderRadius: 20, border: "1px solid " + (voucherFilter === f ? cs.accent : cs.border), background: voucherFilter === f ? cs.accent + "22" : "transparent", color: voucherFilter === f ? cs.accent : cs.muted, cursor: "pointer", fontSize: 12, fontWeight: voucherFilter === f ? 700 : 400 }}>
              {{ active: "Aktif", claimed: "Diklaim", expired: "Expired", cancelled: "Dibatalkan", all: "Semua" }[f]}
            </button>
          ))}
        </div>
        <input value={voucherSearch} onChange={e => setVoucherSearch(e.target.value)}
          onKeyDown={e => e.key === "Enter" && loadVouchers(voucherFilter, voucherSearch)}
          placeholder="Cari kode / phone / nama..."
          style={{ flex: 1, minWidth: 180, padding: "7px 12px", borderRadius: 8, border: "1px solid " + cs.border, background: cs.card, color: cs.text, fontSize: 12 }} />
        <button onClick={() => loadVouchers(voucherFilter, voucherSearch)}
          style={{ padding: "7px 16px", borderRadius: 8, border: "none", background: cs.accent, color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 700 }}>
          {voucherLoading ? "..." : "Cari"}
        </button>
      </div>

      {voucherError && <div role="alert" style={{color:cs.red}}>Daftar voucher belum berhasil diperbarui: {voucherError} <button onClick={()=>loadVouchers(voucherFilter,voucherSearch,voucherPage.offset)}>Coba lagi</button></div>}
      {/* List */}
      {voucherLoading ? (
        <div style={{ textAlign: "center", padding: 32, color: cs.muted }}>Memuat voucher...</div>
      ) : voucherError ? null : voucherList.length === 0 ? (
        <div style={{ textAlign: "center", padding: 32, color: cs.muted }}>Tidak ada voucher ditemukan</div>
      ) : (
        <div style={{ display: "grid", gap: 6 }}>
          {voucherList.map(v => {
            const st = getVoucherStatus(v);
            const canCancel = !v.claimed_at && v.is_valid;
            return (
              <div key={v.id} style={{ background: cs.card, border: "1px solid " + cs.border, borderRadius: 10, padding: "10px 14px", display: "flex", gap: 12, alignItems: "center" }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <span style={{ fontFamily: "monospace", fontWeight: 700, fontSize: 13, color: cs.text, letterSpacing: 1 }}>{v.code}</span>
                    <span style={{ fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 12, background: st.bg, color: st.color }}>{st.label}</span>
                    <span style={{ fontSize: 11, color: cs.muted, background: cs.surface, padding: "2px 8px", borderRadius: 12 }}>{typeLabel(v)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: cs.muted, marginTop: 3 }}>
                    {v.customer_name || "—"} · {v.phone}
                    {v.expires_at && <span style={{ marginLeft: 8 }}>Exp: {v.expires_at}</span>}
                    {v.claimed_at && v.claimed_order_id && <span style={{ marginLeft: 8, color: "#22c55e" }}>→ {v.claimed_order_id}</span>}
                  </div>
                  {v.description && <div style={{ fontSize: 11, color: cs.muted, marginTop: 2, fontStyle: "italic" }}>{v.description}</div>}
                </div>
                {canCancel && (
                  <button onClick={() => handleCancel(v)} disabled={cancellingId === v.id}
                    style={{ padding: "6px 12px", borderRadius: 8, border: "1px solid #f8717144", background: "#fef2f2", color: "#f87171", cursor: cancellingId === v.id ? "not-allowed" : "pointer", fontSize: 11, fontWeight: 600, flexShrink: 0 }}>
                    {cancellingId === v.id ? "..." : "Batalkan"}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
      {!voucherError && <div style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap"}}>
        <button disabled={voucherLoading || voucherPage.offset===0} onClick={()=>loadVouchers(voucherFilter,voucherSearch,Math.max(0,voucherPage.offset-voucherPage.limit))}>Sebelumnya</button>
        <span>{voucherPage.total_filtered ? voucherPage.offset+1 : 0}–{Math.min(voucherPage.offset+voucherPage.limit,voucherPage.total_filtered)} dari {voucherPage.total_filtered}</span>
        <button disabled={voucherLoading || !voucherPage.has_more} onClick={()=>loadVouchers(voucherFilter,voucherSearch,voucherPage.offset+voucherPage.limit)}>Berikutnya</button>
      </div>}
    </fieldset>
  );
}

export default memo(InvoiceView);
