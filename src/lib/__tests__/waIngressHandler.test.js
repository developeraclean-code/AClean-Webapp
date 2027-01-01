import { afterEach, beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ stage: vi.fn(), classify: vi.fn(), suggestion: vi.fn(), update: vi.fn(), register: vi.fn() }));
const sentryCaptureMessage = vi.hoisted(() => vi.fn());
vi.mock("@sentry/node", async original => ({ ...await original(), captureMessage: sentryCaptureMessage }));
vi.mock("../../../api/_auth.js", async original => ({ ...await original(), checkRateLimit: vi.fn(async () => true) }));
vi.mock("../../../api/_ara-customer.js", () => ({ processAraCustomer: vi.fn() }));
vi.mock("../../../api/_payment-media.js", async original => ({ ...await original(), stagePaymentMedia: mocks.stage,
  classifyPaymentMedia: mocks.classify, ensurePaymentSuggestion: mocks.suggestion, updatePaymentMediaJob: mocks.update, registerPaymentMediaReference: mocks.register }));
import { receiveWa, waGroups } from "../../../api/_handlers/wa.js";
import { checkRateLimit } from "../../../api/_auth.js";
import { clearWaProviderCache } from "../../../api/_wa-provider.js";

let requests, captureResult, captureFailure, selectedProvider;
const response = () => ({ status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, setHeader: vi.fn() });
const body = { sender: "628000000002", type: "image", url: "https://api.fonnte.com/t/synthetic.jpg", timestamp: "1792197446" };
beforeEach(() => {
  sentryCaptureMessage.mockClear();
  clearWaProviderCache();
  vi.mocked(checkRateLimit).mockClear();
  vi.stubEnv("SUPABASE_URL", "https://db.invalid");vi.stubEnv("SUPABASE_SERVICE_KEY", "synthetic");vi.stubEnv("FONNTE_TOKEN", "");vi.stubEnv("FONNTE_WEBHOOK_SECRET", "synthetic-fonnte-hook");
  vi.stubEnv("WHACENTER_DEVICE_ID", "synthetic-device");vi.stubEnv("WHACENTER_WEBHOOK_SECRET", "synthetic-whacenter-secret");
  vi.stubEnv("WABLAS_TOKEN", "synthetic-wablas-token");vi.stubEnv("WABLAS_SECRET_KEY", "synthetic-wablas-secret");vi.stubEnv("WABLAS_WEBHOOK_SECRET", "synthetic-wablas-hook");
  vi.stubEnv("AUTOREPLY_ENABLED", "false");vi.stubEnv("FORWARD_TO_OWNER", "false");
  requests=[];captureFailure=false;selectedProvider="fonnte";
  captureResult={receipt_id:"raw-1",received_at:"2026-10-17T00:37:26Z",duplicate:false,message_id:"msg-1",intake_status:"MEDIA_QUEUED",sender_is_internal:false,payment_detect_enabled:true,
    media_job:{id:"job-1",status:"RECEIVED",phone:body.sender}};
  mocks.stage.mockReset().mockImplementation(async () => { requests.push({stage:"R2"});return {ok:true,url:"/api/foto?key=synthetic",job:{...captureResult.media_job,r2_url:"/api/foto?key=synthetic"}}; });
  mocks.classify.mockReset().mockImplementation(async () => { requests.push({stage:"AI"});return {ok:false,error:"synthetic AI timeout"}; });
  mocks.suggestion.mockReset().mockResolvedValue({ok:true,suggestion:{id:"suggestion-1",status:"PENDING"}});
  mocks.update.mockReset().mockResolvedValue({ok:true});mocks.register.mockReset();
  vi.spyOn(console,"info").mockImplementation(()=>{});vi.spyOn(console,"log").mockImplementation(()=>{});vi.spyOn(console,"warn").mockImplementation(()=>{});vi.spyOn(console,"error").mockImplementation(()=>{});
  vi.stubGlobal("fetch",vi.fn(async (raw,options={})=>{
    const url=new URL(raw);requests.push({origin:url.origin,path:url.pathname,method:options.method||"GET",body:options.body?JSON.parse(options.body):null});
    if(url.origin==="https://db.invalid" && url.pathname==="/rest/v1/rpc/capture_wa_webhook_214")return new Response(JSON.stringify(captureFailure?{error:"unavailable"}:captureResult),{status:captureFailure?503:200});
    if(url.origin==="https://db.invalid" && url.pathname==="/rest/v1/app_settings" && url.searchParams.get("key")==="eq.wa_provider")return new Response(JSON.stringify([{key:"wa_provider",value:selectedProvider}]));
    if(url.origin==="https://db.invalid" && url.pathname==="/rest/v1/app_settings")return new Response(JSON.stringify([{key:"wa_autoreply_enabled",value:"false"},{key:"wa_forward_to_owner",value:"false"},{key:"wa_chatbot_enabled",value:"false"},{key:"wa_payment_detect",value:"true"}]));
    if(url.origin==="https://api.fonnte.com" && url.pathname==="/t/synthetic.jpg")return new Response(Buffer.alloc(500,1),{headers:{"content-type":"image/jpeg"}});
    if(url.origin==="https://db.invalid" && url.pathname==="/rest/v1/wa_messages" && options.method==="PATCH")return new Response(JSON.stringify([{id:"msg-1"}]));
    if(url.origin==="https://db.invalid" && url.pathname==="/rest/v1/invoices" && (!options.method || options.method==="GET"))return new Response("[]");
    throw new Error(`Unexpected request in isolated test: ${url.pathname}`);
  }));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.restoreAllMocks();});
const run = async (value, token="synthetic-fonnte-hook") => {const res=response();await receiveWa({method:"POST",headers:{"x-webhook-token":token},query:{},body:value},res);return res;};
it("commits intake before download, secures media before AI, and keeps failures in retry rather than the payment inbox",async()=>{
  const res=await run(body);expect(res.code).toBe(200);expect(mocks.stage).toHaveBeenCalledOnce();expect(mocks.classify).toHaveBeenCalledOnce();
  expect(mocks.stage.mock.calls[0][0].buffer.length).toBe(500);expect(mocks.suggestion).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({patch:expect.objectContaining({status:"FAILED_RETRYABLE"})}));
  const captureIndex=requests.findIndex(r=>r.path?.endsWith("/capture_wa_webhook_214"));
  expect(captureIndex).toBeLessThan(requests.findIndex(r=>r.path==="/t/synthetic.jpg"));
  expect(requests.findIndex(r=>r.stage==="R2")).toBeLessThan(requests.findIndex(r=>r.stage==="AI"));
  expect(requests.some(r=>/invoice_payments|apply_wa_payment/.test(r.path||""))).toBe(false);
  expect(requests.some(r=>r.path==="/rest/v1/wa_messages"&&r.method==="POST")).toBe(false);
});
it("returns retryable 503 rather than falsely acknowledging a failed intake commit",async()=>{
  captureFailure=true;const res=await run(body);expect(res.code).toBe(503);expect(res.body.code).toBe("WA_INGRESS_NOT_DURABLE");
  expect(res.setHeader).toHaveBeenCalledWith("Retry-After","60");expect(mocks.stage).not.toHaveBeenCalled();expect(mocks.classify).not.toHaveBeenCalled();expect(requests.filter(r=>r.path?.endsWith("capture_wa_webhook_214"))).toHaveLength(1);
});
it("does not redownload or rerun AI on a replay of already queued media",async()=>{
  captureResult.duplicate=true;const res=await run(body);expect(res.body.skipped).toBe("duplicate-webhook");expect(mocks.classify).not.toHaveBeenCalled();expect(requests.filter(r=>r.path?.endsWith("capture_wa_webhook_214"))).toHaveLength(1);
});
it("does not spend AI quota before the R2 copy is safe",async()=>{
  mocks.stage.mockResolvedValue({ok:false,error:"synthetic R2 unavailable"});const res=await run(body);
  expect(res.code).toBe(200);expect(mocks.classify).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({id:"job-1",patch:expect.objectContaining({status:"FAILED_RETRYABLE"})}));
});
it("stops invalid input without retry, while preserving the staged reference for manual review", async()=>{
  mocks.classify.mockResolvedValue({ok:false,retryable:false,error:"Format media tidak dikenali"});
  expect((await run(body)).code).toBe(200);
  expect(mocks.classify).toHaveBeenCalledWith(expect.objectContaining({audit:expect.objectContaining({stage:"webhook",mediaJobId:"job-1",attempt:1})}));
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({id:"job-1",patch:expect.objectContaining({status:"FAILED_PERMANENT",next_retry_at:null})}));
  expect(mocks.suggestion).not.toHaveBeenCalled();
  expect(sentryCaptureMessage).not.toHaveBeenCalled();
  expect(requests.some(r=>/invoice_payments|apply_wa_payment|\/ai_usage/.test(r.path||""))).toBe(false);
});
it("alerts on retryable vision failure with a fixed non-sensitive code",async()=>{
  mocks.classify.mockResolvedValue({ok:false,retryable:true,error:"synthetic provider timeout"});
  expect((await run(body)).code).toBe(200);
  expect(sentryCaptureMessage).toHaveBeenCalledWith("WA media AI classification failed",{
    level:"warning",tags:{component:"wa-media",error_code:"WA_VISION_RETRYABLE"},
  });
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({patch:expect.objectContaining({status:"FAILED_RETRYABLE"})}));
});
it.each(["kerusakan_ac", "tidak_relevan", "dokumen"])("never searches invoices or creates a payment for %s, even with a transfer caption",async category=>{
  mocks.classify.mockResolvedValue({ok:true,classification:{category,amount:null}});
  const res=await run({...body,message:"sudah transfer, ini fotonya"});
  expect(res.code).toBe(200);expect(mocks.suggestion).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({patch:expect.objectContaining({status:"IGNORED",next_retry_at:null})}));
  expect(requests.some(r=>r.path?.includes("/invoices"))).toBe(false);
  expect(requests.some(r=>r.origin?.endsWith("r2.cloudflarestorage.com"))).toBe(false);
});
it.each([985000,null])("keeps a recognized receipt with amount %s for human verification, never auto-PAID",async amount=>{
  mocks.classify.mockResolvedValue({ok:true,classification:{category:"bukti_transfer",amount,bank:"BCA"}});
  const res=await run(body);expect(res.code).toBe(200);
  expect(mocks.suggestion).toHaveBeenCalledWith(expect.objectContaining({classification:expect.objectContaining({category:"bukti_transfer",amount})}));
  expect(requests.some(r=>/invoice_payments|apply_wa_payment/.test(r.path||""))).toBe(false);
  expect(requests.some(r=>r.path==="/rest/v1/invoices"&&r.method!=="GET")).toBe(false);
});
it("does not double-process an image caption as a text payment before the R2 mirror",async()=>{
  vi.stubEnv("LLM_API_KEY","synthetic-no-network");await run({...body,message:"Bukti transfer pembayaran Rp 985000"});
  expect(mocks.stage).toHaveBeenCalledOnce();expect(mocks.classify).toHaveBeenCalledOnce();
  expect(requests.some(request=>/anthropic\.com|openai\.com/.test(request.origin||""))).toBe(false);
});
it("mencatat bukti teks dengan tanggal sebelum Rp sebagai PENDING, tanpa melunasi invoice",async()=>{
  vi.stubEnv("LLM_API_KEY","synthetic-no-network");
  const originalFetch=globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async(raw,options)=>{
    const url=new URL(raw);
    if(url.hostname==="api.anthropic.com")return new Response(JSON.stringify({content:[{text:JSON.stringify({is_payment:true,amount:2026,bank:"BCA",transfer_date:"2026-10-21"})}]}));
    if(url.pathname==="/rest/v1/payment_suggestions" && options?.method==="POST"){
      requests.push({path:url.pathname,method:options.method,body:JSON.parse(options.body)});
      return new Response(null,{status:201});
    }
    if(url.pathname==="/rest/v1/orders")return new Response("[]");
    return originalFetch(raw,options);
  });
  const message="m-Transfer :\nBERHASIL\n21 Oct 2026\n19:03:55\nKe 8830883011\nMALDA RETTA\nRp 195,000.00";
  const res=await run({...body,type:"text",url:undefined,message});
  expect(res.code).toBe(200);
  const insert=requests.find(request=>request.path==="/rest/v1/payment_suggestions" && request.method==="POST");
  expect(insert?.body).toMatchObject({amount:195000,status:"PENDING",source:"text"});
  expect(requests.some(request=>/invoice_payments|apply_wa_payment/.test(request.path||""))).toBe(false);
});
it("preserves the captured payment toggle when the later settings refresh is unavailable",async()=>{
  vi.stubEnv("LLM_API_KEY","synthetic-no-network");
  captureResult.payment_detect_enabled=false;captureResult.media_job=null;captureResult.intake_status="RECORDED";
  const originalFetch=globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async(raw,options)=>{
    if(new URL(raw).pathname==="/rest/v1/app_settings" && new URL(raw).searchParams.get("key")!=="eq.wa_provider")return new Response("{}",{status:503});
    return originalFetch(raw,options);
  });
  const res=await run({...body,type:"text",url:undefined,message:"Sudah transfer pembayaran Rp 985000"});
  expect(res.code).toBe(200);expect(mocks.stage).not.toHaveBeenCalled();expect(mocks.classify).not.toHaveBeenCalled();
  expect(requests.some(request=>/anthropic\.com|openai\.com/.test(request.origin||""))).toBe(false);
});
it("does not rerun a terminal media job under a fresh provider event ID",async()=>{
  captureResult.media_job.status="DONE";const res=await run(body);expect(res.body.skipped).toBe("media-already-recorded");expect(mocks.classify).not.toHaveBeenCalled();expect(requests.filter(r=>r.path?.endsWith("capture_wa_webhook_214"))).toHaveLength(1);
});
it("records video without a caption and acknowledges it without AI or an endless HTTP400 loop",async()=>{
  captureResult.intake_status="RECORDED";captureResult.media_job=null;
  const res=await run({...body,type:"video"});expect(res.code).toBe(200);expect(res.body.automated_reply).toBe(false);expect(mocks.classify).not.toHaveBeenCalled();expect(requests.filter(r=>r.path?.endsWith("capture_wa_webhook_214"))).toHaveLength(1);
});
it("retains unresolved media identity for review instead of dropping it or guessing a customer",async()=>{
  captureResult.intake_status="REVIEW";captureResult.media_job=null;captureResult.message_id=null;
  const res=await run({...body,sender:"98765432112345@lid"});expect(res.code).toBe(200);expect(res.body.needs_review).toBe(true);expect(requests.find(r=>r.path?.endsWith("capture_wa_webhook_214")).body.p_event.phone).toBeNull();
});
it("accepts the alternate from shape through the actual handler",async()=>{
  await run({...body,sender:undefined,from:body.sender+"@s.whatsapp.net"});expect(requests.find(r=>r.path?.endsWith("capture_wa_webhook_214")).body.p_event.phone).toBe(body.sender);expect(mocks.stage).toHaveBeenCalledOnce();
});
it("passes a WhaCenter group participant from normalized `from` into the group handler",async()=>{
  selectedProvider="whacenter";clearWaProviderCache();
  const res=response();
  await receiveWa({method:"POST",headers:{},query:{route:"whacenter-webhook",token:"synthetic-whacenter-secret"},body:{
    group:"120000000001@g.us",from:body.sender,media:"https://app.whacenter.com/media/synthetic.jpg",timestamp:"2026-11-10 10:30:00",
  }},res);
  expect(res.code).toBe(200);
  expect(res.body).toMatchObject({status:"skipped",reason:"not_registered"});
  expect(requests.some(request=>request.path==="/rest/v1/user_profiles")).toBe(true);
});
it("does not confuse a photo with missing sender and status metadata with a delivery receipt",async()=>{
  captureResult.intake_status="REVIEW";captureResult.media_job=null;captureResult.message_id=null;
  const res=await run({...body,sender:undefined,status:true});expect(res.body.needs_review).toBe(true);expect(requests.filter(r=>r.path?.endsWith("capture_wa_webhook_214"))).toHaveLength(1);
});
it("still ignores genuine outgoing delivery receipts without DB writes",async()=>{
  const res=await run({state:"delivered",device:"628000000001",stateid:"synthetic"});expect(res.body.ignored).toBe("delivery_receipt");expect(requests).toHaveLength(0);
});
it("still rejects a missing webhook secret before capture",async()=>{
  vi.stubEnv("FONNTE_WEBHOOK_SECRET","secret");const res=await run(body);expect(res.code).toBe(401);expect(requests).toHaveLength(0);
  expect(checkRateLimit).not.toHaveBeenCalled();
});
it("fails closed when the Fonnte webhook secret is not configured",async()=>{
  vi.stubEnv("FONNTE_WEBHOOK_SECRET","");vi.stubEnv("WA_WEBHOOK_SECRET","");
  const res=await run(body);expect(res.code).toBe(503);expect(requests).toHaveLength(0);
  expect(checkRateLimit).not.toHaveBeenCalled();
});
it("does not acknowledge an unauthenticated delivery receipt",async()=>{
  vi.stubEnv("FONNTE_WEBHOOK_SECRET","secret");
  const res=await run({state:"delivered",device:"628000000001",stateid:"synthetic"});
  expect(res.code).toBe(401);expect(requests).toHaveLength(0);
  expect(checkRateLimit).not.toHaveBeenCalled();
});
it("accepts an authenticated delivery receipt without a database call",async()=>{
  vi.stubEnv("FONNTE_WEBHOOK_SECRET","secret");
  const res=response();
  await receiveWa({method:"POST",headers:{"x-webhook-token":"secret"},query:{},body:{state:"delivered",device:"628000000001"}},res);
  expect(res.code).toBe(200);expect(res.body.ignored).toBe("delivery_receipt");
  expect(requests).toHaveLength(0);expect(checkRateLimit).not.toHaveBeenCalled();
});
it("authenticates WhaCenter before reading app_settings and accepts only its selected route",async()=>{
  const unauthenticated=response();
  await receiveWa({method:"POST",headers:{},query:{route:"whacenter-webhook"},body:{from:body.sender,message:"halo"}},unauthenticated);
  expect(unauthenticated.code).toBe(401);expect(requests).toHaveLength(0);
  selectedProvider="whacenter";clearWaProviderCache();
  const accepted=response();
  await receiveWa({method:"POST",headers:{},query:{route:"whacenter-webhook",token:"synthetic-whacenter-secret"},body:{from:body.sender,message:"halo",timestamp:"1792197447"}},accepted);
  expect(accepted.code).toBe(200);
  expect(requests.find(r=>r.path?.endsWith("capture_wa_webhook_214")).body.p_event.payload.provider).toBe("whacenter");
  const fonnteRoute=response();
  await receiveWa({method:"POST",headers:{},query:{route:"receive-wa",token:"synthetic-fonnte-hook"},body:{from:body.sender,message:"halo"}},fonnteRoute);
  expect(fonnteRoute.code).toBe(409);
});
it("rejects unauthenticated WABLAS callbacks before writing provider logs", async () => {
  const res = response();
  await receiveWa({ method: "POST", headers: {}, query: { route: "wablas-webhook", token: "wrong-secret" }, body: {
    id: "forged-status", status: "delivered", phone: body.sender, deviceId: "synthetic-device",
  } }, res);
  expect(res.code).toBe(401);
  expect(requests).toHaveLength(0);
});
it("authenticates WABLAS callbacks and routes its documented inbound media envelope through durable intake", async () => {
  selectedProvider = "wablas";clearWaProviderCache();
  const source = "https://media.wablas.com/proof.jpg";
  const originalFetch = globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async (raw, options = {}) => {
    if (String(raw) === source) { requests.push({ path: "/proof.jpg", stage: "DOWNLOAD" });expect(options.redirect).toBe("manual");return new Response(Buffer.alloc(500, 1), { headers: { "content-type": "image/jpeg" } }); }
    return originalFetch(raw, options);
  });
  const res = response();
  await receiveWa({ method: "POST", headers: {}, query: { route: "wablas-webhook", token: "synthetic-wablas-hook" }, body: {
    id: "wablas-inbound-1", pushName: "Synthetic", isGroup: false, phone: body.sender, message: "Bukti transfer",
    messageType: "image", file: "proof.jpg", url: source, mimeType: "image/jpeg", sender: "628000000001",
    deviceId: "synthetic-device", isFromMe: false, timestamp: "2026-11-11T10:00:00Z",
  } }, res);
  expect(res.code).toBe(200);
  expect(requests.find(r => r.path?.endsWith("capture_wa_webhook_214")).body.p_event.payload.provider).toBe("wablas");
  expect(mocks.stage).toHaveBeenCalledWith(expect.objectContaining({ provider: "wablas", sourceUrl: source }));
  const callback = response();
  await receiveWa({ method: "POST", headers: {}, query: { route: "wablas-webhook", token: "synthetic-wablas-hook" }, body: {
    id: "wablas-outbound-1", status: "delivered", phone: body.sender, deviceId: "synthetic-device", note: "delivered",
  } }, callback);
  expect(callback.code).toBe(200);
  expect(callback.body).toMatchObject({ ok: true, type: "tracking_callback", processed: true });
  expect(requests.some(r => r.path === "/rest/v1/agent_logs" && r.body?.action === "WA_DELIVERY_STATUS")).toBe(true);
});
it("routes the old Settings URL to the same public webhook without exposing another unauthenticated handler",async()=>{
  const {default:router}=await import("../../../api/[route].js");
  const res=response();await router({method:"GET",headers:{},query:{route:"fonnte-webhook"}},res);expect(res.code).toBe(200);expect(res.body.service).toBe("AClean WA Webhook");expect(requests).toHaveLength(0);
  const whacenterRes=response();await router({method:"GET",headers:{},query:{route:"whacenter-webhook"}},whacenterRes);expect(whacenterRes.code).toBe(200);expect(whacenterRes.body.service).toBe("AClean WA Webhook");
});
it("does not invoke inherited Object methods as API handlers",async()=>{
  vi.stubEnv("INTERNAL_API_SECRET","synthetic-internal-token");
  const {default:router}=await import("../../../api/[route].js");
  const res=response();
  await router({method:"GET",headers:{"x-internal-token":"synthetic-internal-token"},query:{route:"constructor"}},res);
  expect(res.code).toBe(404);
  expect(res.body.error).toContain("Route tidak ditemukan");
});

it.each(["jpg", "pdf"])("processes authenticated WhaCenter %s through intake, bounded download, staging and retry", async extension => {
  selectedProvider="whacenter";
  const source=`https://app.whacenter.com/media/synthetic.${extension}`;
  const originalFetch=globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async(raw, options={})=>{
    if(String(raw)===source){requests.push({path:new URL(source).pathname,stage:"DOWNLOAD"});expect(options.redirect).toBe("manual");return new Response(Buffer.alloc(500,1),{headers:{"content-type":extension==="pdf"?"application/pdf":"image/jpeg"}});}
    return originalFetch(raw,options);
  });
  const res=response();
  await receiveWa({method:"POST",headers:{},query:{route:"whacenter-webhook",token:"synthetic-whacenter-secret"},body:{from:body.sender,media:source,timestamp:"2026-11-10 10:30:13"}},res);
  expect(res.code).toBe(200);
  expect(requests.find(r=>r.path?.endsWith("capture_wa_webhook_214")).body.p_event).toMatchObject({media_url:source,type:extension==="pdf"?"document":"image",payload:{provider:"whacenter"}});
  expect(mocks.stage).toHaveBeenCalledWith(expect.objectContaining({provider:"whacenter",sourceUrl:source}));
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({patch:expect.objectContaining({status:"FAILED_RETRYABLE"})}));
  expect(requests.findIndex(r=>r.path?.endsWith("capture_wa_webhook_214"))).toBeLessThan(requests.findIndex(r=>r.stage==="DOWNLOAD"));
  expect(requests.findIndex(r=>r.stage==="R2")).toBeLessThan(requests.findIndex(r=>r.stage==="AI"));
});

it("pins webhook replies to the authenticated gateway across a global provider switch",async()=>{
  selectedProvider="whacenter";vi.stubEnv("OWNER_PHONE","628000000009");
  const originalFetch=globalThis.fetch.getMockImplementation();let sent=false;
  globalThis.fetch.mockImplementation(async(raw,options={})=>{
    const url=new URL(raw);
    if(url.hostname==="app.whacenter.com" && url.pathname==="/api/send"){
      sent=true;expect(options.body.get("number")).toBe("628000000009");return new Response(JSON.stringify({status:true}));
    }
    if(url.pathname==="/rest/v1/app_settings" && url.searchParams.get("key")!=="eq.wa_provider")return new Response(JSON.stringify([{key:"wa_forward_to_owner",value:"true"}]));
    const result=await originalFetch(raw,options);
    if(url.pathname.endsWith("capture_wa_webhook_214")){selectedProvider="fonnte";clearWaProviderCache();}
    return result;
  });
  const res=response();
  await receiveWa({method:"POST",headers:{},query:{route:"whacenter-webhook",token:"synthetic-whacenter-secret"},body:{from:body.sender,message:"hello",timestamp:"2026-11-10 11:00:00"}},res);
  expect(res.code).toBe(200);expect(sent).toBe(true);
});

it("keeps database group discovery available with WhaCenter and no Fonnte credential",async()=>{
  selectedProvider="whacenter";
  const originalFetch=globalThis.fetch.getMockImplementation();
  globalThis.fetch.mockImplementation(async(raw,options={})=>{
    if(new URL(raw).pathname==="/rest/v1/wa_group_discovery")return new Response(JSON.stringify([{group_id:"120000000001@g.us",group_name:"Synthetic team"}]));
    return originalFetch(raw,options);
  });
  const res=response();await waGroups({method:"GET",query:{action:"discovery-list"}},res);
  expect(res.code).toBe(200);expect(res.body.count).toBe(1);
  const unsupported=response();await waGroups({method:"GET",query:{action:"fonnte-list"}},unsupported);
  expect(unsupported.code).toBe(409);
});

it.each(["kerusakan_ac", "dokumen", "tidak_relevan"])("links the staged chat preview before AI decides the photo is %s", async category => {
  mocks.classify.mockResolvedValue({ok:true,classification:{category,amount:null}});
  const res=await run(body);expect(res.code).toBe(200);
  const patch=requests.find(r=>r.path==="/rest/v1/wa_messages" && r.method==="PATCH");
  expect(patch?.body.image_url).toBe('/api/foto?key=synthetic');
  expect(mocks.suggestion).not.toHaveBeenCalled();
  expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({patch:expect.objectContaining({status:"IGNORED"})}));
});
it("keeps a chat preview available when payment AI times out",async()=>{
  const res=await run(body);expect(res.code).toBe(200);
  const patchIndex=requests.findIndex(r=>r.path==="/rest/v1/wa_messages" && r.method==="PATCH");
  expect(patchIndex).toBeGreaterThan(requests.findIndex(r=>r.stage==="R2"));
  expect(patchIndex).toBeLessThan(requests.findIndex(r=>r.stage==="AI"));
});
