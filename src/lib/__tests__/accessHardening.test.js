import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import router from "../../../api/[route].js";
import { signAppToken } from "../../../api/_auth.js";
import { deliveryUrl, mediaCookie } from "../../../api/_media-access.js";
import { setPortalMediaSession } from "../../../api/_portal-media-access.js";
import { sendDispatchWA } from "../dispatchWa.js";
import { mergedInvoiceWA } from "../mergedInvoiceWa.js";

const admin = "00000000-0000-4000-8000-000000000010";
const owner = "00000000-0000-4000-8000-000000000011";
const tech = "00000000-0000-4000-8000-000000000012";
const aToken = "a".repeat(48);
const bToken = "b".repeat(48);
const aKey = "laporan/JOB-A/photo.png";
const bKey = "laporan/JOB-B/photo.png";
let rows, storage, upstream, writes, png;

function response() {
  return { code: 200, headers: {}, status(n) { this.code = n; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(body) { this.body = body; return this; }, send(body) { this.body = body; return this; }, end() { return this; } };
}
async function call(route, { user, claimRole = "Owner", method = "POST", body = {}, query = {}, headers = {} } = {}) {
  const res = response();
  if (user) headers = { ...headers, "x-internal-token": signAppToken({ userId:user, role:claimRole, name:"Stale claim" }) };
  await router({ method, body, headers, socket:{remoteAddress:"127.0.0.1"}, query:{ ...query, route } }, res);
  return res;
}
function cookie(token) {
  const res = response();
  const portal = setPortalMediaSession(res,token);
  return { portal, cookie:res.headers["set-cookie"].split(";")[0] };
}
beforeEach(async () => {
  for (const [k,v] of Object.entries({SUPABASE_URL:"https://db.invalid",SUPABASE_SERVICE_KEY:"test",INTERNAL_API_SECRET:"fixture-secret",
    APP_URL:"https://app.invalid",R2_ACCESS_KEY:"x",R2_SECRET_KEY:"x",R2_ACCOUNT_ID:"local",R2_BUCKET_NAME:"sample"})) vi.stubEnv(k,v);
  rows = {
    user_profiles:[{id:admin,name:"Admin",role:"Admin",active:true},{id:owner,name:"Owner",role:"Owner",active:true},
      {id:tech,name:"Tim A",role:"Teknisi",active:true}],
    orders:[{id:"JOB-A",phone:"6281234567890",customer:"A",teknisi:"Tim A",maintenance_client_id:"CLIENT-A"},
      {id:"JOB-B",phone:"6281334567890",customer:"B",teknisi:"Tim B",maintenance_client_id:"CLIENT-B"}],
    service_reports:[{job_id:"JOB-A",status:"VERIFIED",foto_urls:[aKey,bKey]},{job_id:"JOB-B",status:"VERIFIED",foto_urls:[bKey]}],
    maintenance_clients:[{id:"CLIENT-A",name:"A",portal_token:"mtk_"+"a".repeat(40),token_active:true},{id:"CLIENT-B",name:"B",portal_token:"mtk_"+"b".repeat(40),token_active:true}],
    customer_tokens:[{token:aToken,phone:"6281234567890",expires_at:"2099-01-01"},{token:bToken,phone:"6281334567890",expires_at:"2099-01-01"}],
  };
  png = await sharp({create:{width:2,height:2,channels:3,background:"red"}}).png().toBuffer();
  storage = new Map([[aKey,png],[bKey,png]]); upstream = []; writes = [];
  vi.stubGlobal("fetch",vi.fn(async (input, options={}) => {
    const u = new URL(input), method = options.method || "GET";
    if (u.host.endsWith(".r2.cloudflarestorage.com")) {
      upstream.push(method);
      const key = decodeURIComponent(u.pathname.split("/").slice(2).join("/"));
      if (method === "PUT") storage.set(key,Buffer.from(options.body));
      return storage.has(key) ? new Response(storage.get(key)) : new Response(null,{status:404});
    }
    if (u.host !== "db.invalid") throw new Error("Unexpected external request");
    if (u.pathname.endsWith("/rl_hit")) return Response.json(1);
    if (method !== "GET") {
      writes.push({path:u.pathname,method});
      if (u.pathname.endsWith("/customer_tokens") && method === "PATCH") return Response.json([{token:JSON.parse(options.body).token}]);
      return Response.json({});
    }
    const name = u.pathname.split("/").at(-1);
    let data = rows[name] || [];
    for (const [k,v] of u.searchParams) {
      if (v.startsWith("eq.")) data = data.filter(r => String(r[k]) === v.slice(3));
      if (v === "not.is.null") data = data.filter(r => r[k] != null);
      if (k === "or") data = data.filter(r => v.slice(1,-1).split(",").some(test => {
        const [f,,value] = test.split("."); return String(r[f]) === value;
      }));
    }
    const fields = u.searchParams.get("select")?.split(",");
    return Response.json(fields ? data.map(r=>Object.fromEntries(fields.map(k=>[k,r[k]]))) : data);
  }));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.useRealTimers();});

describe("authorization across the unified API",()=>{
  it.each(["update","toggle-active","reset-password","delete"])("rejects Admin %s of Owner before a write",async action=>{
    expect((await call("manage-user",{user:admin,body:{action,userId:owner,name:"Test",active:false,password:"fixture-only"}})).code).toBe(403);
    expect(writes).toEqual([]);
  });
  it("requires a current active caller and a verified target",async()=>{
    rows.user_profiles[0].active=false;
    expect((await call("manage-user",{user:admin,body:{action:"reset-password",userId:tech,password:"fixture-only"}})).code).toBe(403);
    rows.user_profiles[0].active=true;
    expect((await call("manage-user",{user:admin,body:{action:"reset-password",userId:tech.replace(/12$/,"13"),password:"fixture-only"}})).code).toBe(404);
    expect(writes).toHaveLength(0);
    expect((await call("manage-user",{user:admin,body:{action:"reset-password",userId:tech,password:"fixture-only"}})).code).toBe(200);
    expect(writes).toHaveLength(1);
  });
  it("refuses photo reads by strangers and unassigned staff before contacting storage",async()=>{
    const get = headers=>call("foto",{method:"GET",query:{key:bKey},headers});
    expect((await get({})).code).toBe(401);
    expect((await get({cookie:mediaCookie(tech).split(";")[0]})).code).toBe(403);
    expect(upstream).toEqual([]);
    const ok=await get({cookie:mediaCookie(owner).split(";")[0]});
    expect(ok.code).toBe(200);expect(ok.headers["cache-control"]).toContain("no-store");
    rows.user_profiles[1].active=false;
    expect((await get({cookie:mediaCookie(owner).split(";")[0]})).code).toBe(403);
    expect(upstream).toEqual(["GET"]);
  });
  it("limits delivery grants to one object and fifteen minutes",async()=>{
    const query=Object.fromEntries(new URL(deliveryUrl(aKey,"photo.png")).searchParams);
    expect((await call("foto",{method:"GET",query})).code).toBe(200);
    expect((await call("foto",{method:"GET",query:{...query,key:bKey}})).code).toBe(403);
    vi.useFakeTimers();vi.setSystemTime(Date.now()+901000);
    expect((await call("foto",{method:"GET",query})).code).toBe(403);
  });
  it("isolates customer tabs, validates report scope and revokes expired portal access",async()=>{
    const a=cookie(aToken), b=cookie(bToken);
    const get=(key,portal,credential)=>call("portal-foto",{method:"GET",query:{key,portal},headers:{cookie:credential}});
    expect((await get(aKey,a.portal,a.cookie)).code).toBe(200);
    expect((await get(bKey,b.portal,b.cookie)).code).toBe(200);
    expect((await get(bKey,a.portal,a.cookie)).code).toBe(404);
    expect((await get(aKey,a.portal,b.cookie)).code).toBe(404);
    rows.customer_tokens[0].expires_at="2001-01-01";
    expect((await get(aKey,a.portal,a.cookie)).code).toBe(401);
    expect(upstream).toEqual(["GET","GET"]);
  });
  it("issues portal links only for the authoritative order and enabled contract",async()=>{
    const body={order_id:"JOB-A",phone:"6281234567890",maintenance_client_id:"CLIENT-B"};
    expect((await call("generate-customer-token",{user:tech,body})).code).toBe(403);
    expect((await call("generate-customer-token",{user:admin,body:{...body,phone:"6281334567890"}})).code).toBe(409);
    const ok=await call("generate-customer-token",{user:admin,body});
    expect(ok.body.token).toBe(rows.maintenance_clients[0].portal_token);
    expect(ok.body.link).toBe(`https://status.aclean.id/${rows.maintenance_clients[0].portal_token}`);
    rows.maintenance_clients[0].token_active=false;
    expect((await call("generate-customer-token",{user:admin,body})).code).toBe(403);
    expect(writes).toEqual([]);
  });
  it("issues invoice customer links using the customer domain",async()=>{
    rows.invoices=[{id:"INV",phone:"6281234567890",customer:"A"}];
    rows.customer_tokens[0].id="TOKEN-A";
    const result=await call("generate-customer-token",{user:admin,body:{invoice_id:"INV"}});
    expect(result.code).toBe(200);
    expect(result.body.link).toBe(`https://status.aclean.id/${aToken}`);
  });
  it("passes the issued link to a merged invoice message and PDF",async()=>{
    rows.invoices=[{id:"INV-A",phone:"6281234567890",customer:"A"}];
    rows.customer_tokens[0].id="TOKEN-A";
    const getPortalLink=async (phone, invoice_id)=>(await call("generate-customer-token",{user:admin,body:{phone,invoice_id}})).body.link;
    const sendDocumentWA=vi.fn().mockResolvedValue({ok:true,audited:true});
    const uploadMergedInvoicePDFForWA=vi.fn().mockResolvedValue({url:"https://app.invalid/api/foto?key=invoices%2Ffixture.pdf",filename:"invoice.pdf"});
    const result=await mergedInvoiceWA([
      {id:"INV-A",phone:"6281234567890",customer:"A",total:100,created_at:"2026-12-01"},
      {id:"INV-B",phone:"6281234567890",customer:"A",total:200,created_at:"2026-12-02"},
    ], {getPortalLink,uploadMergedInvoicePDFForWA,sendDocumentWA,addAgentLog:vi.fn(),showNotif:vi.fn(),
      samePhone:(a,b)=>a===b,fmt:String,currentUser:{name:"Fixture"},appSettings:{}});
    const link=`https://status.aclean.id/${aToken}`;
    expect(result.ok).toBe(true);
    expect(uploadMergedInvoicePDFForWA.mock.calls[0][1]).toBe(link);
    expect(sendDocumentWA.mock.calls[0][0]).toMatchObject({phone:"6281234567890",attachment:{filename:"invoice.pdf"}});
    expect(sendDocumentWA.mock.calls[0][0].message).toContain(link);
  });
  it("reports a merged invoice failure without naming a different provider",async()=>{
    const showNotif=vi.fn();
    const result=await mergedInvoiceWA([
      {id:"INV-A",phone:"6281234567890",customer:"A",total:100},
      {id:"INV-B",phone:"6281234567890",customer:"A",total:200},
    ], {getPortalLink:async()=>null,uploadMergedInvoicePDFForWA:async()=>null,
      sendDocumentWA:async()=>({ok:false}),addAgentLog:vi.fn(),showNotif,
      samePhone:(a,b)=>a===b,fmt:String,currentUser:{name:"Fixture"},appSettings:{}});
    expect(result.ok).toBe(false);
    expect(showNotif.mock.calls.at(-1)[0]).toContain("provider WhatsApp yang aktif");
    expect(showNotif.mock.calls.at(-1)[0]).not.toContain("Fonnte");
  });
  it.each([false,true])("passes the issued %s maintenance link to customer dispatch",async isMaintenance=>{
    if (!isMaintenance) {
      rows.orders[0].maintenance_client_id=null;
      rows.customer_tokens[0].id="TOKEN-A";
    }
    const backend=globalThis.fetch;
    globalThis.fetch=vi.fn((url,options)=>String(url)==="/api/generate-customer-token"
      ? call("generate-customer-token",{user:admin,body:JSON.parse(options.body)}).then(r=>Response.json(r.body,{status:r.code}))
      : backend(url,options));
    const sendWA=vi.fn().mockResolvedValue(true);
    const supabase={from:()=>({insert:async()=>({}),update:()=>({eq:async()=>({})})})};
    await sendDispatchWA({id:"JOB-A",phone:"6281234567890",customer:"A",teknisi:"Tim A",date:"2026-12-30",time:"09:00"},
      {_apiHeaders:async()=>({}),addAgentLog:vi.fn(),appSettings:{customer_portal_enabled:"true"},currentUser:{name:"Admin"},
        sendWA,showNotif:vi.fn(),supabase,teknisiData:[{name:"Tim A",phone:"6281111111111"}]});
    const token=isMaintenance ? rows.maintenance_clients[0].portal_token : aToken;
    expect(sendWA).toHaveBeenCalledTimes(2);
    expect(sendWA.mock.calls[1][0]).toBe("6281234567890");
    expect(sendWA.mock.calls[1][1]).toContain(`https://status.aclean.id/${token}`);
  });
  it("does not mark a customer portal message sent when the provider reports failure",async()=>{
    const backend=globalThis.fetch;
    globalThis.fetch=vi.fn((url,options)=>String(url)==="/api/generate-customer-token"
      ? call("generate-customer-token",{user:admin,body:JSON.parse(options.body)}).then(r=>Response.json(r.body,{status:r.code}))
      : backend(url,options));
    const sendWA=vi.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const update=vi.fn(()=>({eq:async()=>({})}));
    const supabase={from:()=>({insert:async()=>({}),update})};
    const showNotif=vi.fn();
    await sendDispatchWA({id:"JOB-A",phone:"6281234567890",customer:"A",teknisi:"Tim A",date:"2026-12-30",time:"09:00"},
      {_apiHeaders:async()=>({}),addAgentLog:vi.fn(),appSettings:{customer_portal_enabled:"true"},currentUser:{name:"Admin"},
        sendWA,showNotif,supabase,teknisiData:[{name:"Tim A",phone:"6281111111111"}]});
    expect(update).not.toHaveBeenCalled();
    expect(showNotif).toHaveBeenCalledWith(expect.stringContaining("belum terkirim"));
  });
  it("returns only assigned client fields and denies other unit lists",async()=>{
    const data=await call("maintenance",{user:tech,body:{action:"list-clients",job_id:"JOB-A"}});
    expect(data.body.clients).toEqual([{id:"CLIENT-A",name:"A"}]);
    expect((await call("maintenance",{user:tech,body:{action:"list-units",client_id:"CLIENT-B",job_id:"JOB-A"}})).code).toBe(403);
    expect((await call("maintenance",{user:tech,body:{action:"client-portal-access",id:"CLIENT-A"}})).code).toBe(403);
    expect((await call("maintenance",{user:admin,body:{action:"list-clients"}})).body.clients.every(c=>!("portal_token" in c))).toBe(true);
  });
  it.each(["Owner","Admin","Finance","Teknisi","Helper"])("enforces the portal and media scope for %s",async role=>{
    const profile = rows.user_profiles.find(p=>p.id===tech);
    profile.role = role;
    const manager = ["Owner","Admin"].includes(role);
    const field = ["Teknisi","Helper"].includes(role);
    const body = {action:"list-clients",job_id:"JOB-A"};
    const list = await call("maintenance",{user:tech,body});
    expect(list.code).toBe(role==="Finance" ? 403 : 200);
    if (list.code===200) {
      expect(list.body.clients.map(c=>c.id)).toEqual(field ? ["CLIENT-A"] : ["CLIENT-A","CLIENT-B"]);
      expect(list.body.clients.every(c=>!("portal_token" in c))).toBe(true);
    }
    const issue=await call("generate-customer-token",{user:tech,body:{order_id:"JOB-A"}});
    expect(issue.code).toBe(manager ? 200 : 403);
    const read = key => call("foto",{method:"GET",query:{key},headers:{cookie:mediaCookie(tech).split(";")[0]}});
    expect((await read(aKey)).code).toBe(role==="Finance" ? 403 : 200);
    expect((await read(bKey)).code).toBe(manager ? 200 : 403);
    const invoice = "invoices/fixture.pdf";
    storage.set(invoice,Buffer.from("%PDF-1.7 fixture"));
    const pdf = await read(invoice);
    expect(pdf.code).toBe(field ? 403 : 200);
    if (pdf.code===200) expect(pdf.headers["content-disposition"]).toBe("attachment");
  });
  it("keeps a maintenance invoice attached to its own contract",async()=>{
    rows.invoices=[{id:"INV",phone:"6281234567890",maintenance_client_id:"CLIENT-A"}];
    const issue=()=>call("generate-customer-token",{user:owner,body:{invoice_id:"INV"}});
    expect((await issue()).body.token).toBe(rows.maintenance_clients[0].portal_token);
    rows.invoices[0].job_id="JOB-B";
    expect((await issue()).code).toBe(409);
    expect(writes).toEqual([]);
  });
  it("requires financial evidence before showing Finance an inbound WhatsApp image",async()=>{
    rows.user_profiles[2].role="Finance";
    const key="wa-inbox/2026-12/inbound.png";
    rows.wa_payment_media_jobs=[{id:"M",r2_key:key,invoice_id:null}];
    storage.set(key,png);
    const read=()=>call("foto",{method:"GET",query:{key},headers:{cookie:mediaCookie(tech).split(";")[0]}});
    expect((await read()).code).toBe(403);
    rows.wa_payment_media_jobs[0].invoice_id="INV";
    expect((await read()).code).toBe(200);
    expect(upstream).toEqual(["GET"]);
  });
  it("returns unavailable on profile dependency failure before reading storage",async()=>{
    globalThis.fetch.mockResolvedValueOnce(new Response(null,{status:503}));
    const res=await call("foto",{method:"GET",query:{key:aKey},headers:{cookie:mediaCookie(owner).split(";")[0]}});
    expect(res.code).toBe(503);
    expect(upstream).toEqual([]);
  });
  it("accepts a complete invoice PDF, downloads it as an attachment, and isolates legacy markup",async()=>{
    const pdf = Buffer.from("%PDF-1.7\nfixture\n%%EOF\n");
    const upload = await call("upload-foto",{user:owner,body:{folder:"invoices",mimeType:"application/pdf",base64:pdf.toString("base64")}});
    expect(upload.code).toBe(200);
    const query = Object.fromEntries(new URL(deliveryUrl(upload.body.key,"Invoice.pdf")).searchParams);
    const file = await call("foto",{method:"GET",query});
    expect(file.code).toBe(200);
    expect(file.headers["content-disposition"]).toBe('attachment; filename="Invoice.pdf"');
    expect(file.body).toEqual(pdf);
    const key="service-reports/legacy.html";
    storage.set(key,Buffer.from("historical text"));
    const legacy = await call("foto",{method:"GET",query:{key},headers:{cookie:mediaCookie(owner).split(";")[0]}});
    expect(legacy.headers["content-type"]).toBe("application/octet-stream");
    expect(legacy.headers["content-disposition"]).toBe("attachment");
    expect(legacy.headers["x-content-type-options"]).toBe("nosniff");
  });
  it("inspects actual upload bytes and stores only re-encoded images in an authorized namespace",async()=>{
    const post=(body)=>call("upload-foto",{user:tech,body:{reportId:"JOB-A",mimeType:"image/png",...body}});
    expect((await post({action:"presign"})).code).toBe(400);
    expect((await post({base64:Buffer.from("<html>fixture</html>").toString("base64")})).code).toBe(415);
    expect((await post({base64:png.subarray(0,20).toString("base64")})).code).toBe(415);
    expect((await post({reportId:"JOB-B",base64:png.toString("base64")})).code).toBe(403);
    expect(upstream).toEqual([]);
    const ok=await post({base64:Buffer.concat([png,Buffer.from("fixture trailer")]).toString("base64"),hash:"client-name"});
    expect(ok.code).toBe(200);expect(ok.body.key).toMatch(/^laporan\/JOB-A\/[0-9a-f]{64}\.png$/);
    expect(storage.get(ok.body.key).includes(Buffer.from("fixture trailer"))).toBe(false);
    expect((await sharp(storage.get(ok.body.key)).metadata()).width).toBe(2);
  });
});
