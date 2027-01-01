import { deliveryUrl } from "../../../api/_media-access.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyPaymentMedia, ensurePaymentSuggestion, hasPaymentMediaHint, manualPaymentReviewReason, normalizePaymentClassification,
  parsePaymentClassification, registerPaymentMediaReference, stagePaymentMedia, retryOnePaymentMediaJob, preservePaymentEvidence, paymentMediaDownloadRetry, PAYMENT_MEDIA_PROMPT,
} from "../../../api/_payment-media.js";
import { foto, isSafeFotoKey, sniffWaInboxMimeType } from "../../../api/_handlers/foto.js";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('strict receipt classification and quarantine', () => {
  it('prompt excludes reviews, AC photos, invoices and incomplete transfers, while keeping blurry receipts', () => {
    for (const term of ['ulasan Google', 'Foto AC', 'pending', 'transfer_amount:null', 'biaya admin']) expect(PAYMENT_MEDIA_PROMPT).toContain(term);
    expect(normalizePaymentClassification({category:'bukti_transfer',document_type:'invoice',amount:985000}).category).toBe('dokumen');
    expect(normalizePaymentClassification({category:'bukti_transfer',document_type:'payment_receipt',amount:null})).toMatchObject({category:'bukti_transfer',amount:null});
  });
  it.each(['kerusakan_ac','tidak_relevan','dokumen'])('blocks %s even if forceReview, amount, or invoice candidates are passed', async category => {
    const network=vi.fn();vi.stubGlobal('fetch',network);
    expect(await ensurePaymentSuggestion({supabaseUrl:'https://db.test',serviceKey:'key',job:{id:'j1'},classification:{category,amount:985000},forceReview:true})).toMatchObject({skipped:true});
    expect(network).not.toHaveBeenCalled();
  });
  it('archives recognized proof under wa-inbox before a suggestion, preserving the worker lease', async () => {
    for(const [key,value] of Object.entries({R2_ACCESS_KEY:'key',R2_SECRET_KEY:'secret',R2_ACCOUNT_ID:'account'}))vi.stubEnv(key,value);
    const key='wa-staging/2026-10/0123456789abcdef01234567.jpg';
    const job={id:'j1',phone:'628000000002',mime_type:'image/jpeg',r2_key:key,r2_url:'/api/foto?key='+encodeURIComponent(key)};
    const network=vi.fn(async (url,opts)=>{
      if(opts?.method==='PUT')return {ok:true};
      if(opts?.method==='PATCH')return {ok:true,json:async()=>[{id:job.id}]};
      throw new Error('unexpected network call');
    });vi.stubGlobal('fetch',network);
    const result=await preservePaymentEvidence({supabaseUrl:'https://db.test',serviceKey:'key',job,mediaBuffer:Buffer.from([255,216,255]),leaseToken:'lease1'});
    expect(result).toMatchObject({ok:true,job:{r2_key:key.replace('wa-staging/','wa-inbox/')}});
    expect(network.mock.calls[0][0]).toContain('/wa-inbox/');
    expect(network.mock.calls[1][0]).toContain('lease_token=eq.lease1');
    expect(JSON.parse(network.mock.calls[1][1].body)).not.toHaveProperty('lease_token');
  });
  it('does not create a suggestion if archiving the receipt fails', async () => {
    for(const [key,value] of Object.entries({R2_ACCESS_KEY:'key',R2_SECRET_KEY:'secret',R2_ACCOUNT_ID:'account'}))vi.stubEnv(key,value);
    const network=vi.fn().mockResolvedValue({ok:false,status:503,text:async()=>''});vi.stubGlobal('fetch',network);
    const result=await ensurePaymentSuggestion({supabaseUrl:'https://db.test',serviceKey:'key',job:{id:'j1',r2_key:'wa-staging/2026-10/0123456789abcdef01234567.jpg',r2_url:'temp',phone:'628000000002'},classification:{category:'bukti_transfer',amount:985000},mediaBuffer:Buffer.from([255,216,255])});
    expect(result.ok).toBe(false);expect(network).toHaveBeenCalledTimes(1);
  });
  it('does not rerun AI or download an already-classified non-payment after an interrupted worker', async () => {
    const network=vi.fn(async (url,opts)=>url.includes('/rpc/')?{ok:true,json:async()=>({id:'j1',category:'kerusakan_ac',attempts:2})}:{ok:true,json:async()=>[{id:'j1'}]});
    vi.stubGlobal('fetch',network);
    expect(await retryOnePaymentMediaJob({supabaseUrl:'https://db.test',serviceKey:'key'})).toMatchObject({ok:true,ignored:1,retried:0});
    expect(network).toHaveBeenCalledTimes(2);expect(JSON.parse(network.mock.calls[1][1].body)).toMatchObject({status:'IGNORED'});
  });
  it.each(['kerusakan_ac','dokumen','tidak_relevan','TIMEOUT'])('retry classifies %s without manufacturing a payment suggestion', async category => {
    for(const [key,value] of Object.entries({R2_ACCESS_KEY:'key',R2_SECRET_KEY:'secret',R2_ACCOUNT_ID:'account'}))vi.stubEnv(key,value);
    const network=vi.fn(async (url,opts)=>{
      if(url.includes('/rpc/claim_wa_payment_media'))return {ok:true,json:async()=>({id:'j1',phone:'628000000002',r2_key:'wa-inbox/2026-10/0123456789abcdef01234567.jpg',r2_url:'proof',attempts:3})};
      if(url.includes('r2.cloudflarestorage.com'))return {ok:true,arrayBuffer:async()=>new Uint8Array([255,216,255]).buffer,headers:new Headers({'content-type':'image/jpeg'})};
      if(url.includes('api.anthropic.com')){
        if(category==='TIMEOUT')throw new Error('AI timeout');
        return {ok:true,json:async()=>({content:[{text:JSON.stringify({category})}]})};
      }
      if(opts?.method==='PATCH')return {ok:true,json:async()=>[{id:'j1'}]};
      throw new Error('Unexpected call '+new URL(url).pathname);
    });vi.stubGlobal('fetch',network);
    const result=await retryOnePaymentMediaJob({supabaseUrl:'https://db.test',serviceKey:'key',apiKey:'synthetic'});
    expect(result).toMatchObject(category==='TIMEOUT'?{ok:false,failed:1}:{ok:true,ignored:1});
    expect(network.mock.calls.some(([url])=>/invoices|payment_suggestions/.test(url))).toBe(false);
    expect(JSON.parse(network.mock.calls.at(-1)[1].body)).toMatchObject({status:category==='TIMEOUT'?'FAILED_PERMANENT':'IGNORED',next_retry_at:null});
  });
});

describe("WA payment media classification", () => {
  it("proxy foto menerima object wa-inbox dari R2 tanpa membuka traversal", () => {
    expect(isSafeFotoKey("wa-inbox/2026-10/0123456789abcdef01234567.jpg")).toBe(true);
    expect(isSafeFotoKey("wa-inbox/2026-10/0123456789abcdef01234567.pdf")).toBe(true);
    expect(isSafeFotoKey("wa-inbox/../secret.jpg")).toBe(false);
    expect(isSafeFotoKey("backup/secret.json")).toBe(false);
  });
  it("metadata media WA tidak dapat menyamarkan HTML sebagai foto", () => {
    expect(sniffWaInboxMimeType(Buffer.from([0xff, 0xd8, 0xff, 0x00]))).toBe("image/jpeg");
    expect(sniffWaInboxMimeType(Buffer.from("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffWaInboxMimeType(Buffer.from("<script>alert(1)</script>"))).toBeNull();
  });
  it("proxy memaksa HTML palsu dari wa-inbox menjadi unduhan", async () => {
    vi.stubEnv("R2_ACCESS_KEY", "key");
    vi.stubEnv("R2_SECRET_KEY", "secret");
    vi.stubEnv("R2_ACCOUNT_ID", "account");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      headers: new Headers({ "content-type": "text/html" }),
      arrayBuffer: async () => new TextEncoder().encode("<script>alert(1)</script>").buffer,
    }));
    const headers = {};
    const response = {
      status(code) { this.code = code; return this; },
      json() { return this; },
      setHeader(name, value) { headers[name] = value; },
      send() { return this; },
    };
    vi.stubEnv("APP_URL", "https://app.example.test");
    vi.stubEnv("INTERNAL_API_SECRET", "fixture-secret");
    await foto({ method:"GET", query: Object.fromEntries(new URL(deliveryUrl("wa-inbox/2026-10/0123456789abcdef01234567.jpg")).searchParams) }, response);
    expect(response.code).toBe(200);
    expect(headers["Content-Type"]).toBe("application/octet-stream");
    expect(headers["Content-Disposition"]).toBe("attachment");
  });
  it("tidak menjadikan invoice terbuka, caption atau lookup gagal sebagai bukti pembayaran", () => {
    expect(manualPaymentReviewReason({ category: "dokumen" })).toBeNull();
    expect(manualPaymentReviewReason({ category: "tidak_relevan", message: "sudah transfer ya" })).toBeNull();
    expect(manualPaymentReviewReason({ category: "kerusakan_ac", hasOpenInvoice: true })).toBeNull();
    expect(manualPaymentReviewReason({ category: "tidak_relevan", invoiceLookupError: "HTTP 503" })).toBeNull();
    expect(manualPaymentReviewReason({ category: "kerusakan_ac", message: "AC bocor" })).toBeNull();
    expect(hasPaymentMediaHint("Bukti pembayaran terlampir")).toBe(true);
    expect(hasPaymentMediaHint("Saya lampirkan bukti ya")).toBe(true);
    expect(hasPaymentMediaHint("Foto AC bocor")).toBe(false);
  });
  it("memakai nominal transfer, bukan total debit yang termasuk biaya admin", () => {
    const parsed = normalizePaymentClassification({
      category: "bukti_transfer",
      transfer_amount: "Rp 200.000",
      fee_amount: "2.500",
      total_debit: "202500",
      bank: "Bank Central Asia",
      transfer_date: "2026-09-29",
    });
    expect(parsed.amount).toBe(200000);
    expect(parsed.fee_amount).toBe(2500);
    expect(parsed.total_debit).toBe(202500);
  });

  it("tidak mengalikan nominal 100x saat OCR menyertakan sen nol", () => {
    expect(normalizePaymentClassification({ category: "bukti_transfer", transfer_amount: "Rp 950.000,00" }).amount).toBe(950000);
    expect(normalizePaymentClassification({ category: "bukti_transfer", transfer_amount: "Rp 950,000.00" }).amount).toBe(950000);
  });

  it("tetap kompatibel dengan response AI lama yang hanya punya amount", () => {
    expect(normalizePaymentClassification({ category: "bukti_transfer", amount: 150000 }).amount).toBe(150000);
  });

  it("kategori AI tak dikenal masuk dokumen untuk review manual", () => {
    expect(normalizePaymentClassification({ category: "receipt", amount: 150000 }).category).toBe("dokumen");
  });

  it("membaca JSON walau dibungkus markdown", () => {
    const parsed = parsePaymentClassification('```json\n{"category":"bukti_transfer","transfer_amount":200000}\n```');
    expect(parsed).toMatchObject({ category: "bukti_transfer", amount: 200000 });
  });

  it("mengembalikan retryable saat provider AI timeout/error", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network timeout"));
    const result = await classifyPaymentMedia({
      buffer: Buffer.from([255,216,255,0]), mimeType: "image/jpeg", apiKey: "test", fetchImpl,
    });
    expect(result).toMatchObject({ ok: false, retryable: true, error: "network timeout" });
  });

  it("memproses response sukses dan menormalkan nominal", async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        content: [{ text: '{"category":"bukti_transfer","transfer_amount":200000,"fee_amount":2500,"total_debit":202500}' }],
        usage: { input_tokens: 10, output_tokens: 5 },
      }),
    });
    const result = await classifyPaymentMedia({
      buffer: Buffer.from([255,216,255,0]), mimeType: "image/jpeg", apiKey: "test", fetchImpl,
    });
    expect(result.ok).toBe(true);
    expect(result.classification).toMatchObject({ amount: 200000, fee_amount: 2500, total_debit: 202500 });
  });

  it("mendaftarkan referensi sebelum download agar kegagalan tidak silent", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true, json: async () => [{ id: "job-1", status: "RECEIVED", phone: "628179527958" }],
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await registerPaymentMediaReference({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      sourceUrl: "https://fonnte/image.jpeg", phone: "628179527958", senderName: "Ibu Dian",
    });
    expect(result).toMatchObject({ ok: true, job: { id: "job-1" } });
    expect(fetchMock.mock.calls[0][1].headers.Prefer).toContain("ignore-duplicates");
  });

  it("webhook duplikat memakai object R2 yang sama tanpa upload ulang", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: "job-1", status: "DONE", r2_key: "wa-inbox/a.jpg", r2_url: "/api/foto?key=a" }],
    });
    vi.stubGlobal("fetch", fetchMock);
    const result = await stagePaymentMedia({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      sourceUrl: "https://fonnte/image.jpeg", phone: "628179527958",
      buffer: Buffer.alloc(2048), mimeType: "image/jpeg",
    });
    expect(result).toMatchObject({ ok: true, duplicate: true, key: "wa-inbox/a.jpg" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("membuat review manual bukti transfer tanpa nominal tanpa otomatis menautkan invoice", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "INV-1", job_id: "JOB-1", total: 200000, phone: "628179527958", status: "UNPAID" }] })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "SUG-1", amount: null }] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await ensurePaymentSuggestion({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      job: { id: "job-1", phone: "628179527958", sender_name: "Ibu Dian", r2_url: "/api/foto?key=a" },
      pendingReason: "AI timeout",
      classification: { category: "bukti_transfer", amount: null },
    });
    expect(result).toMatchObject({ ok: true, invoice: null, suggestion: { id: "SUG-1" } });
    const payload = JSON.parse(fetchMock.mock.calls.at(-1)[1].body);
    expect(payload).toMatchObject({ amount: null, invoice_id: null, media_job_id: "job-1", validation_status: "PENDING" });
  });
  it("AI gagal tetap dilacak worker tetapi tidak mengotori daftar pembayaran", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "SUG-REVIEW", status: "PENDING" }] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await ensurePaymentSuggestion({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      job: { id: "job-review", phone: "628179527958", r2_url: "/api/foto?key=receipt.jpg" },
      pendingReason: "AI gagal membaca foto", forceReview: true,
    });
    expect(result).toMatchObject({ ok: true, skipped: true, reason: "not_payment_evidence" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("tetap menyimpan bukti ke review saat pencarian invoice gagal", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "SUG-LOOKUP", status: "PENDING" }] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await ensurePaymentSuggestion({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      job: { id: "job-lookup", phone: "628179527958", r2_url: "/api/foto?key=receipt.jpg" },
      classification: { category: "bukti_transfer", amount: 200000 },
    });
    expect(result).toMatchObject({ ok: true, suggestion: { id: "SUG-LOOKUP" }, invoice: null });
    const payload = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(payload.raw_message).toContain("Pencocokan invoice gagal");
    expect(payload.invoice_id).toBeNull();
  });
  it("media yang butuh review manual tidak otomatis terikat ke kandidat invoice", async () => {
    const invoice = { id: "INV-CUSTOMER", job_id: "JOB-CUSTOMER", phone: "628179527958", status: "UNPAID", total: 200000 };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => [] })
      .mockResolvedValueOnce({ ok: true, json: async () => [{ id: "SUG-STAFF", status: "PENDING" }] });
    vi.stubGlobal("fetch", fetchMock);
    const result = await ensurePaymentSuggestion({
      supabaseUrl: "https://example.supabase.co", serviceKey: "service",
      job: { id: "job-staff", phone: invoice.phone, r2_url: "/api/foto?key=staff.jpg" },
      classification: { category: "bukti_transfer", amount: 200000 }, forceReview: true,
      pendingReason: "Diteruskan staf", invoiceMatch: { kind: "single", invoices: [invoice], candidates: [invoice] },
    });
    expect(result).toMatchObject({ ok: true, invoice: null });
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({
      invoice_id: null, order_id: null, match_source: "wa_image_review", amount: 200000,
    });
  });
});


describe("durable payment retry", () => {
  it("backs off WhaCenter 429/timeouts through seven attempts, but ends 404 immediately", () => {
    const now = Date.parse("2026-11-13T01:00:00Z");
    const job = { provider: "whacenter", created_at: "2026-11-13T00:00:00Z" };
    expect(paymentMediaDownloadRetry({ job, error: "WhaCenter media HTTP 429 [WA_MEDIA_HTTP_429]", attempt: 3, now })).toEqual({
      retryable: true, nextRetryAt: "2026-11-13T01:15:00.000Z",
    });
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_TIMEOUT]", attempt: 4, retryAfterMs: 45 * 60_000, now }).nextRetryAt)
      .toBe("2026-11-13T01:45:00.000Z");
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_HTTP_503]", attempt: 6, now }).retryable).toBe(true);
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_UND_ERR_CONNECT_TIMEOUT]", attempt: 3, now }).retryable).toBe(true);
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_TIMEOUT]", attempt: 7, now }).retryable).toBe(false);
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_HTTP_404]", attempt: 1, now }).retryable).toBe(false);
    expect(paymentMediaDownloadRetry({ job: { ...job, created_at: "2026-11-11T00:00:00Z" }, error: "[WA_MEDIA_HTTP_429]", attempt: 3, now }).retryable).toBe(false);
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_REDIRECT_HOST_REJECTED]", attempt: 1, now }).retryable).toBe(true);
    expect(paymentMediaDownloadRetry({ job, error: "[WA_MEDIA_REDIRECT_REJECTED]", attempt: 1, now }).retryable).toBe(false);
    const recovered = { ...job, created_at: "2026-11-11T00:00:00Z", manual_retry_count: 1,
      manual_retry_requested_at: "2026-11-13T00:45:00Z" };
    expect(paymentMediaDownloadRetry({ job: recovered, error: "[WA_MEDIA_HTTP_429]", attempt: 3, now }).retryable).toBe(true);
    expect(paymentMediaDownloadRetry({ job: { ...recovered, manual_retry_requested_at: "2026-11-11T00:00:00Z" },
      error: "[WA_MEDIA_HTTP_429]", attempt: 3, now }).retryable).toBe(false);
  });
  const job = { id: "j1", phone: "6281234567890", r2_url: "/api/foto?key=proof.jpg", category: "bukti_transfer", transfer_amount: 950000, attempts: 2 };
  const invoices = [500000,450000].map((total,n)=>({id:`I${n}`,phone:job.phone,status:"UNPAID",total}));
  const response = data => ({ok:true,json:async()=>data});
  it("does not fall back to unleased work if migration or database access fails", async () => {
    const mock=vi.fn().mockResolvedValue({ok:false,status:404});vi.stubGlobal("fetch",mock);
    expect(await retryOnePaymentMediaJob({supabaseUrl:"https://db.test",serviceKey:"key"})).toMatchObject({error:expect.stringContaining("migrasi 210")});
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("ignores an empty queue without downloading media or calling AI", async () => {
    const mock=vi.fn().mockResolvedValue(response(null));vi.stubGlobal("fetch",mock);
    expect(await retryOnePaymentMediaJob({supabaseUrl:"https://db.test",serviceKey:"key"})).toMatchObject({checked:0,retried:0});
    expect(mock).toHaveBeenCalledTimes(1);
  });
  it("memprioritaskan referensi Fonnte yang belum aman di R2", async () => {
    const urgent = { id: "urgent", phone: job.phone, source_url: "https://fonnte.test/expired.jpg", attempts: 3 };
    const mock = vi.fn(async (url, options) => {
      if (url.includes("/rpc/claim_wa_payment_media")) return response(urgent);
      if (options?.method === "PATCH") return response([{ id: urgent.id }]);
      if (url === urgent.source_url) return { ok: false, status: 404 };
      throw new Error("Unexpected call: " + url);
    });
    vi.stubGlobal("fetch", mock);
    const result = await retryOnePaymentMediaJob({supabaseUrl:"https://db.test",serviceKey:"key"});
    expect(result).toMatchObject({checked:1,failed:1});
    expect(mock.mock.calls.some(([url]) => url.includes("status=in.(STORED,FAILED_RETRYABLE)"))).toBe(false);
    expect(JSON.parse(mock.mock.calls.at(-1)[1].body).status).toBe("FAILED_PERMANENT");
  });
  it("reuses OCR without AI/download and propagates database errors to cron", async () => {
    const mock = vi.fn(async (url, options) => {
      if (url.includes("/rpc/claim_wa_payment_media")) return response({ ...job, attempts: 3 });
      if (options?.method === "PATCH") return response([{ id: job.id }]);
      if (url.includes("status=eq.PAID")) return response([]);
      if (url.includes("/invoices?")) return response(invoices);
      if (url.includes("payment_suggestions?on_conflict")) return {ok:false,status:400,text:async()=>"42P10"};
      throw new Error("Unexpected network call: " + url);
    });
    vi.stubGlobal("fetch",mock);
    const result=await retryOnePaymentMediaJob({supabaseUrl:"https://db.test",serviceKey:"key"});
    expect(result).toMatchObject({ok:false,suggestion:0,error:expect.stringContaining("42P10")});
    const last=JSON.parse(mock.mock.calls.at(-1)[1].body);
    expect(last).toMatchObject({status:"FAILED_PERMANENT",next_retry_at:null});
  });
  it("records the unique multi-invoice match without assigning the newest invoice", async () => {
    const mock=vi.fn().mockResolvedValueOnce(response(invoices)).mockResolvedValueOnce(response([])).mockImplementationOnce(async(_url,opts)=>response([{id:"s1",...JSON.parse(opts.body)}]));
    vi.stubGlobal("fetch",mock);
    const result=await ensurePaymentSuggestion({supabaseUrl:"https://db.test",serviceKey:"key",job,classification:{amount:950000}});
    expect(result).toMatchObject({ok:true,inserted:true,invoice:null,suggestion:{invoice_id:null,match_source:"wa_image_ai_multi",amount:950000}});
    expect(result.suggestion.raw_message).toContain("I0, I1");
  });
  it.each(["CONFIRMED","DISMISSED"])("does not reopen a %s suggestion on webhook replay", async status => {
    const mock=vi.fn().mockResolvedValueOnce(response(invoices)).mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([{id:"s1",status,amount:950000}]));
    vi.stubGlobal("fetch",mock);
    const result=await ensurePaymentSuggestion({supabaseUrl:"https://db.test",serviceKey:"key",job,classification:{amount:950000}});
    expect(result).toMatchObject({ok:true,inserted:false,suggestion:{status}});
    expect(mock).toHaveBeenCalledTimes(4);
    expect(mock.mock.calls[2][1].headers.Prefer).toContain("ignore-duplicates");
  });
  it("only enriches a still-pending AI-timeout fallback",async()=>{
    const mock=vi.fn().mockResolvedValueOnce(response(invoices)).mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([])).mockResolvedValueOnce(response([{id:"s1",status:"PENDING",match_source:"wa_image_ai_pending"}])).mockResolvedValueOnce(response([{id:"s1",amount:950000}]));
    vi.stubGlobal("fetch",mock);
    const result=await ensurePaymentSuggestion({supabaseUrl:"https://db.test",serviceKey:"key",job,classification:{amount:950000}});
    expect(result.suggestion.amount).toBe(950000);
    expect(mock.mock.calls[4][0]).toContain("status=eq.PENDING&match_source=eq.wa_image_ai_pending");
  });
});

it('does not reuse a settled proof even when the customer has a newer open invoice',async()=>{
  const mock=vi.fn().mockResolvedValueOnce({ok:true,json:async()=>[{id:'NEW',phone:'6281234567890',status:'UNPAID',total:950000}]}).mockResolvedValueOnce({ok:true,json:async()=>[{id:'PAID-1'}]});
  vi.stubGlobal('fetch',mock);
  const result=await ensurePaymentSuggestion({supabaseUrl:'https://db.test',serviceKey:'key',job:{id:'j1',phone:'6281234567890',r2_url:'/api/foto?key=proof.jpg'},classification:{category:'bukti_transfer',amount:950000}});
  expect(result).toMatchObject({ok:true,alreadySettled:true,inserted:false,invoice:{id:'PAID-1'}});
  expect(mock.mock.calls.every(([,options])=>!options.method)).toBe(true);
});
