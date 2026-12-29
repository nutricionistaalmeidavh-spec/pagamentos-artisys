import {pdvBillingStatus,pdvBillingStatusPath} from './pdv-billing-status.mjs';
import {createCheckout,checkoutUrlForId,verifyCheckoutPayment,verifyPaymentEvent,AsaasValidationRejection} from './asaas.mjs';
import {mercadoPagoReady,createPaymentLink,verifyLinkPayment,paymentReversed} from './mercadopago.mjs';
import {REMINDER_SCHEMA,sendReminders} from './purchase-reminders.mjs';
import {licenseFor,licenseMode,announceSale,releaseSiteLicense,warnOwner} from './site-licenses.mjs';
import {forwardPdvPlatformAdmin} from './pdv-platform-admin.mjs';
import {isHubProduct,needsBuyerBinding,bindingForOffer,checkoutBinding} from './hub-buyer-binding.mjs';
import {diagnoseAsaas} from './asaas-diagnostic.mjs';
import {CATALOG_DRAFTS} from './catalog-drafts.mjs';
import {offerCategory,commercialTemplatesPending,isUnpublishedHubCourse} from './hub-course-catalog.mjs';
import {PDV_SAAS_OFFER_TEMPLATES,validPdvSaasOffer} from './pdv-saas-offers.mjs';
import {publishVerifiedSystems} from './system-offer-publication.mjs';
import {systemReleaseAdmin} from './system-release-admin.mjs';
import {devkitReleaseAdmin} from './devkit-release-admin.mjs';
import {verifyReleaseGithubOidc} from './github-oidc.mjs';
import {SYSTEMS,defaultSystemVariant,systemVariants,resolveOrderArtifact,artifactForPaidOrder,downloadReadiness,verifyStoredRelease,isDevkit,KITS_BY_ARTIFACT} from './delivery-catalog.mjs';

const schema=[
  "CREATE TABLE IF NOT EXISTS offers(id TEXT PRIMARY KEY,product_id TEXT NOT NULL,name TEXT NOT NULL,description TEXT NOT NULL DEFAULT '',price_cents INTEGER NOT NULL CHECK(price_cents>0),currency TEXT NOT NULL DEFAULT 'BRL',sale_type TEXT NOT NULL DEFAULT 'one_time',delivery_mode TEXT NOT NULL DEFAULT 'manual',artifact_name TEXT,active INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS order_buyer_bindings(order_id TEXT PRIMARY KEY,binding TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS coupons(code TEXT PRIMARY KEY,percent_off INTEGER NOT NULL CHECK(percent_off BETWEEN 1 AND 90),active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,offer_id TEXT NOT NULL,product_id TEXT NOT NULL,customer_email TEXT NOT NULL,customer_name TEXT NOT NULL DEFAULT '',amount_cents INTEGER NOT NULL,original_amount_cents INTEGER NOT NULL,coupon_code TEXT,currency TEXT NOT NULL DEFAULT 'BRL',sale_type TEXT NOT NULL,delivery_mode TEXT NOT NULL,artifact_name TEXT,status TEXT NOT NULL DEFAULT 'pending',payment_provider TEXT,checkout_id TEXT UNIQUE,provider_payment_id TEXT UNIQUE,checkout_url TEXT,checkout_state TEXT NOT NULL DEFAULT 'not_started',fulfillment_status TEXT NOT NULL DEFAULT 'not_started',subscription_id TEXT,access_hash TEXT NOT NULL,idem_key TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(customer_email,idem_key))",
  "CREATE TABLE IF NOT EXISTS provider_events(id TEXT PRIMARY KEY,event_type TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'received',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT,next_attempt_at INTEGER NOT NULL DEFAULT 0,locked_at INTEGER NOT NULL DEFAULT 0,received_at TEXT NOT NULL,processed_at TEXT)",
  "CREATE TABLE IF NOT EXISTS fulfillments(id TEXT PRIMARY KEY,order_id TEXT NOT NULL,action TEXT NOT NULL DEFAULT 'activate',status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_attempt_at INTEGER NOT NULL DEFAULT 0,locked_at INTEGER NOT NULL DEFAULT 0,response_json TEXT,last_error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,UNIQUE(order_id,action))",
  "CREATE TABLE IF NOT EXISTS audit_logs(id TEXT PRIMARY KEY,kind TEXT NOT NULL,subject_id TEXT NOT NULL,details TEXT NOT NULL,created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS order_recoveries(id TEXT PRIMARY KEY,order_id TEXT NOT NULL,access_hash TEXT,created_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS idx_order_recoveries ON order_recoveries(order_id,created_at)",
  "CREATE INDEX IF NOT EXISTS idx_events_pending ON provider_events(status,next_attempt_at)",
  "CREATE INDEX IF NOT EXISTS idx_jobs_pending ON fulfillments(status,next_attempt_at)",
  "CREATE INDEX IF NOT EXISTS idx_orders_pending ON orders(status,created_at)",
  "CREATE TABLE IF NOT EXISTS release_approvals(artifact_name TEXT PRIMARY KEY,approved_at TEXT NOT NULL,review_note TEXT NOT NULL)",
  ...REMINDER_SCHEMA
];
// Fora de venda por decisão do dono: não aparece no catálogo público nem aceita pedido novo, mesmo por link antigo.
const RETIRED_OFFERS=new Set(['pdv-nexus','pdv-total-saas-mensal','pdv-total-saas-anual']);
const now=()=>new Date().toISOString(),uuid=()=>crypto.randomUUID();
const json=(value,status=200,headers={})=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...headers}});
const fail=(code,status=400)=>Object.assign(new Error(code),{status});
const isObj=x=>x&&typeof x==='object'&&!Array.isArray(x)?x:{};
const validId=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_.-]{2,79}$/.test(x);
const validArtifact=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/.test(x)&&x!=='.'&&x!=='..';
const validEmail=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x);
const headerToken=request=>String(request.headers.get('authorization')||'').replace(/^Bearer /i,'').trim();
const bytes=x=>new TextEncoder().encode(String(x));
const digest=async text=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes(text)))).map(v=>v.toString(16).padStart(2,'0')).join('');
const safeEqual=async (a,b)=>{
 if(!a||!b)return false;
 const [x,y]=await Promise.all([digest(a),digest(b)]);let diff=0;
 for(let i=0;i<64;i++)diff|=x.charCodeAt(i)^y.charCodeAt(i);
 return diff===0;
};
const selection={id:'id',offerId:'offer_id',productId:'product_id',amountCents:'amount_cents',currency:'currency',saleType:'sale_type',status:'status',paymentProvider:'payment_provider',checkoutUrl:'checkout_url',checkoutState:'checkout_state',fulfillmentStatus:'fulfillment_status',createdAt:'created_at'};
const publicOrder=row=>{
 if(!row)return null;
 const out=Object.fromEntries(Object.entries(selection).map(([k,v])=>[k,row[v]??null]));
 const release=artifactForPaidOrder(row);
 if(release){out.platform=release.platform||'Código-fonte';out.version=release.version||null;out.downloadName=release.fileName;}
 return out;
};
// Situação da licença para a página do pedido: nunca inclui o código, que só vai por e-mail.
async function customerOrder(d,row){
 const mode=licenseMode(row.product_id);
 if(row.status!=='paid'||mode==='none')return publicOrder(row);
 if(mode==='manual')return {...publicOrder(row),license:'manual'};
 const job=await one(d,"SELECT status FROM fulfillments WHERE order_id=? AND action='license'",row.id);
 return job?{...publicOrder(row),license:job.status==='delivered'?'sent':job.status==='awaiting_manual'?'manual':'sending'}:publicOrder(row);
}
const query=(db,sql,...args)=>db.prepare(sql).bind(...args);
let readyDb=null,readyPromise=null;
async function initialize(env){
 if(!env.PAGAMENTO_ARTISYS_DB)throw fail('d1_not_configured',503);
 if(readyDb!==env.PAGAMENTO_ARTISYS_DB){readyDb=env.PAGAMENTO_ARTISYS_DB;readyPromise=null;}
 if(!readyPromise)readyPromise=env.PAGAMENTO_ARTISYS_DB.batch(schema.map(sql=>env.PAGAMENTO_ARTISYS_DB.prepare(sql))).catch(e=>{readyPromise=null;throw e;});
 await readyPromise;
}
const read=async (request)=>{const raw=await request.text();if(raw.length>131072)throw fail('payload_too_large',413);try{return raw?JSON.parse(raw):{};}catch{throw fail('invalid_json');}};
const one=async(db,sql,...args)=>query(db,sql,...args).first();
const rows=async(db,sql,...args)=>(await query(db,sql,...args).all()).results||[];
const exec=async(db,sql,...args)=>query(db,sql,...args).run();
async function audit(db,kind,subject,details){await exec(db,"INSERT INTO audit_logs(id,kind,subject_id,details,created_at) VALUES(?,?,?,?,?)",uuid(),kind,subject,JSON.stringify(details),now());}

const CATALOG_SOURCE='devkittools-sistemas-2026-10-09';
async function insertMissingCatalogDrafts(db){
 // Falha fechada: esta operação nunca publica ou atualiza um registro existente.
 if(CATALOG_DRAFTS.length!==67||CATALOG_DRAFTS.some(x=>x.active!==false))throw Error('catalog_draft_invalid');
 const stamp=now();
 const statements=CATALOG_DRAFTS.map(v=>db.prepare("INSERT OR IGNORE INTO offers(id,product_id,name,description,price_cents,currency,sale_type,delivery_mode,artifact_name,active,created_at,updated_at) VALUES(?,?,?,?,?,'BRL',?,?,?,?,?,?)").bind(v.id,v.productId,v.name,v.description,v.priceCents,v.saleType,v.deliveryMode,v.artifactName||null,0,stamp,stamp));
 const result=await db.batch(statements);
 const created=result.reduce((sum,item)=>sum+Number(item?.meta?.changes||0),0);
 return {expected:CATALOG_DRAFTS.length,created,alreadyExisting:CATALOG_DRAFTS.length-created,active:false};
}
async function insertMissingPdvSaasDrafts(db){
 // Strictly additive, always inactive, with user-approved R$89/R$899; existing rows are untouched.
 const stamp=now();
 const result=await db.batch(PDV_SAAS_OFFER_TEMPLATES.map(t=>db.prepare(
  "INSERT OR IGNORE INTO offers(id,product_id,name,description,price_cents,currency,sale_type,delivery_mode,artifact_name,active,created_at,updated_at) VALUES(?,?,?,?,?,'BRL',?,?,?,?,?,?)"
 ).bind(t.id,t.productId,t.name,t.description,t.priceCents,t.saleType,'webhook',null,0,stamp,stamp)));
 return {created:result.reduce((n,row)=>n+Number(row?.meta?.changes||0),0)};
}
async function prepareSystemDrafts(db){
 const results=[];
 for(const [offerId] of SYSTEMS){
  const first=defaultSystemVariant(offerId),artifact=first.key.slice('releases/'.length);
  const changed=await exec(db,"UPDATE offers SET delivery_mode='download',artifact_name=?,updated_at=? WHERE id=? AND active=0 AND delivery_mode='manual' AND (artifact_name IS NULL OR artifact_name='')",artifact,now(),offerId);
  results.push({id:offerId,updated:Number(changed.meta?.changes||0)});
 }
 if(results.some(x=>x.updated))await audit(db,'download_offers_prepared','four_systems',results);
 return results;
}
async function initialCatalogImport(env){
 const db=env.PAGAMENTO_ARTISYS_DB;
 await insertMissingPdvSaasDrafts(db);
 const done=await one(db,"SELECT id FROM audit_logs WHERE kind='catalog_seed_completed' AND subject_id=? LIMIT 1",CATALOG_SOURCE);
 if(done)return;
 const result=await insertMissingCatalogDrafts(db);
 await audit(db,'catalog_seed_completed',CATALOG_SOURCE,result);
}

async function admin(request,env){
 if(!env.ADMIN_TOKEN||env.ADMIN_TOKEN.length<32)throw fail('admin_not_configured',503);
 if(!await safeEqual(headerToken(request),env.ADMIN_TOKEN))throw fail('unauthorized',401);
}
async function authorizedOrder(request,env,id,accessCode=headerToken(request)){
 const found=await one(env.PAGAMENTO_ARTISYS_DB,'SELECT * FROM orders WHERE id=?',id);
 if(!found||!accessCode)throw fail('order_not_found',404);
 const hash=await digest(accessCode);
 if(await safeEqual(hash,found.access_hash))return found;
 // Código novo, emitido quando o comprador confirmou o e-mail em outro navegador. O original continua valendo.
 if(await one(env.PAGAMENTO_ARTISYS_DB,'SELECT id FROM order_recoveries WHERE order_id=? AND access_hash=?',id,hash))return found;
 throw fail('order_not_found',404);
}
const RECOVERY_LIMIT=8;
const accessSecret=()=>Array.from(crypto.getRandomValues(new Uint8Array(32))).map(v=>v.toString(16).padStart(2,'0')).join('');
/** Reabre o pedido para quem tem o link dele e confirma o e-mail da compra. */
async function recoverOrder(d,id,email){
 const row=await one(d,'SELECT * FROM orders WHERE id=?',id);
 if(!row)throw fail('order_not_found',404);
 const since=new Date(Date.now()-3600000).toISOString(),attempt=uuid();
 // Registra antes de contar: tentativas simultâneas não passam do limite.
 await exec(d,'INSERT INTO order_recoveries(id,order_id,access_hash,created_at) VALUES(?,?,NULL,?)',attempt,id,now());
 const used=await one(d,'SELECT COUNT(*) AS total FROM order_recoveries WHERE order_id=? AND created_at>?',id,since);
 if(Number(used?.total||0)>RECOVERY_LIMIT)throw fail('too_many_attempts',429);
 if(!await safeEqual(email,row.customer_email))throw fail('order_not_found',404);
 const secret=accessSecret();
 await exec(d,'UPDATE order_recoveries SET access_hash=? WHERE id=?',await digest(secret),attempt);
 return {order:await customerOrder(d,row),orderAccessToken:secret};
}
const priceWith=(cents,discount)=>Math.max(1,Math.round(cents*(100-(discount?.percent_off||0))/100));
const activeCoupon=(d,code)=>one(d,'SELECT * FROM coupons WHERE code=? AND active=1',code);
// Endereço comercial do checkout. Sem CHECKOUT_URL, tudo continua no endereço do Worker.
function checkoutBase(env){try{const u=new URL(env.CHECKOUT_URL);return u.protocol==='https:'?u:null;}catch{return null;}}
async function markPaid(env,order,origin,proof=null){
 if(order.status==='paid')return;
 if(order.status!=='pending')throw fail('invalid_transition',409);
 if(proof&&!['asaas','mercadopago'].includes(order.payment_provider))throw fail('provider_mismatch',409);
 const d=env.PAGAMENTO_ARTISYS_DB,t=now(),paymentId=proof?.paymentId||null;
 const taken=paymentId?await one(d,'SELECT id FROM orders WHERE provider_payment_id=?',paymentId):null;
 if(taken&&taken.id!==order.id)throw fail('payment_already_consumed',409);
 const updated=await exec(d,"UPDATE orders SET status='paid',checkout_state='paid',provider_payment_id=COALESCE(?,provider_payment_id),subscription_id=COALESCE(?,subscription_id),fulfillment_status='pending',updated_at=? WHERE id=? AND status='pending'",paymentId,proof?.subscriptionId||null,t,order.id);
 if(!updated.meta?.changes)return;
 await exec(d,"INSERT OR IGNORE INTO fulfillments(id,order_id,action,status,created_at,updated_at) VALUES(?,?, 'activate','pending',?,?)",uuid(),order.id,t,t);
 if(order.payment_provider==='mercadopago'){
  if(licenseFor(order.product_id))await enqueue(env,order,'license');
  await enqueue(env,order,'notify');
 }
 await audit(d,'payment_confirmed',order.id,{origin,paymentId,...(proof?.duplicates?{duplicatePayments:proof.duplicates}:{})});
}
async function enqueue(env,order,action){
 await exec(env.PAGAMENTO_ARTISYS_DB,"INSERT OR IGNORE INTO fulfillments(id,order_id,action,status,created_at,updated_at) VALUES(?,?,?,'pending',?,?)",uuid(),order.id,action,now(),now());
}
function connectorFor(env,product){
 let conf={};try{conf=isObj(JSON.parse(env.PRODUCT_CONNECTORS_JSON||'{}'));}catch{}
 return isObj(conf[product]);
}
async function hmac(secret,input){
 const key=await crypto.subtle.importKey('raw',bytes(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,bytes(input)))).map(v=>v.toString(16).padStart(2,'0')).join('');
}
async function deliver(env,job){
 const order=await one(env.PAGAMENTO_ARTISYS_DB,'SELECT * FROM orders WHERE id=?',job.order_id);
 if(!order)throw Error('order_missing');
 if(job.action==='license'||job.action==='notify'||job.action==='notify-refund'){
  if(job.action==='license'&&order.status!=='paid')throw Error('order_not_paid');
  const done=job.action==='license'?await releaseSiteLicense(env,order,job.attempts):{status:'delivered',reason:null};
  if(job.action==='notify')await announceSale(env,order);
  if(job.action==='notify-refund')await warnOwner(env,order,'Pagamento devolvido: '+order.product_id,'O Mercado Pago informou estorno ou contestação. O download foi bloqueado; se havia licença, suspenda na Central de Licenças.');
  await exec(env.PAGAMENTO_ARTISYS_DB,'UPDATE fulfillments SET status=?,last_error=?,updated_at=? WHERE id=?',done.status,done.reason,now(),job.id);
  await audit(env.PAGAMENTO_ARTISYS_DB,'delivery_'+(done.status==='delivered'?'confirmed':'needs_owner'),order.id,{action:job.action,reason:done.reason});
  return;
 }
 if(job.action!=='revoke'&&order.status!=='paid')throw Error('order_not_paid');
 if(job.action==='activate'&&order.delivery_mode==='manual'){
  await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='awaiting_manual',updated_at=? WHERE id=?",now(),job.id);
  await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE orders SET fulfillment_status='awaiting_manual' WHERE id=?",order.id);return;
 }
 if(job.action==='revoke'&&order.delivery_mode==='download'){
  await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='delivered',last_error=NULL,updated_at=? WHERE id=?",now(),job.id);
  await audit(env.PAGAMENTO_ARTISYS_DB,'download_access_revoked',order.id,{action:job.action});
  return;
 }
 if(job.action==='activate'&&order.delivery_mode==='download'){
  const release=artifactForPaidOrder(order);
  if(!release||!env.PAGAMENTO_ARTISYS_ARQUIVOS){
   await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='waiting_configuration',last_error='r2_or_artifact_not_configured',updated_at=? WHERE id=?",now(),job.id);
   await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE orders SET fulfillment_status='waiting_configuration' WHERE id=?",order.id);return;
  }
  const checked=await verifyStoredRelease(env,release);
  if(!checked.verified){
   await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='waiting_configuration',last_error='artifact_not_verified',updated_at=? WHERE id=?",now(),job.id);
   await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE orders SET fulfillment_status='waiting_configuration' WHERE id=?",order.id);return;
  }
 }else{
  const target=connectorFor(env,order.product_id),origin=String(env.CONNECTOR_ALLOWED_ORIGINS||'').split(',').map(x=>x.trim());
  if(!target.url||!target.secret){
   await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='waiting_configuration',last_error='connector_missing',updated_at=? WHERE id=?",now(),job.id);
   if(job.action==='activate')await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE orders SET fulfillment_status='waiting_configuration' WHERE id=?",order.id);
   return;
  }
  const uri=new URL(target.url);
  if(uri.protocol!=='https:'||!origin.includes(uri.origin)||uri.username||uri.password)throw Error('connector_origin_rejected');
  const action=job.action==='revoke'?'license.revoke':job.action.startsWith('renew:')?'license.renew':'license.activate';
  const buyerRow=needsBuyerBinding(order.product_id)?await one(env.PAGAMENTO_ARTISYS_DB,'SELECT binding FROM order_buyer_bindings WHERE order_id=?',order.id):null;
  if(needsBuyerBinding(order.product_id)&&!buyerRow?.binding)throw Error('buyer_binding_missing');
  const payload=JSON.stringify({event:'artisys.'+action,orderId:order.id,productId:order.product_id,email:order.customer_email,customerName:order.customer_name,amountCents:order.amount_cents,currency:order.currency,saleType:order.sale_type,...checkoutBinding(order.product_id,buyerRow?.binding),...(isHubProduct(order.product_id)?{orderCreatedAt:order.created_at}:{}),idempotencyKey:job.id});
  const ts=String(Date.now()),signature=await hmac(target.secret,ts+'.'+payload);
  const response=await fetch(uri.toString(),{method:'POST',headers:{'content-type':'application/json','x-artisys-timestamp':ts,'x-artisys-signature':'sha256='+signature,'x-artisys-delivery-id':job.id},body:payload,signal:AbortSignal.timeout(10000),redirect:'manual'});
  const confirmation=await response.json().catch(()=>null);
  if(!response.ok||confirmation?.accepted!==true)throw Error('connector_delivery_unconfirmed');
 }
 await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE fulfillments SET status='delivered',last_error=NULL,updated_at=? WHERE id=?",now(),job.id);
 if(job.action==='activate')await exec(env.PAGAMENTO_ARTISYS_DB,"UPDATE orders SET fulfillment_status='delivered' WHERE id=?",order.id);
 await audit(env.PAGAMENTO_ARTISYS_DB,'delivery_confirmed',order.id,{action:job.action});
}
// Recupera somente um checkout já recebido em webhook autenticado do Asaas.
// Requer callback EXATO, valor, status e pedido corretos; nunca cria cobrança.
async function recoverOrphanCheckoutFromEvent(env,checkout){
 const callbacks=isObj(checkout.callback);
 const url=String(callbacks.successUrl||'');
 let orderId;
 try{
  const parsed=new URL(url),expected=new URL(env.PUBLIC_BASE_URL);
  if(parsed.origin!==expected.origin||parsed.pathname!=='/pedido'||parsed.searchParams.size!==1)return null;
  orderId=parsed.searchParams.get('id');
 }catch{return null;}
 if(!/^[a-f0-9-]{36}$/.test(String(orderId||'')))return null;
 const expectedCallback=new URL('/pedido?id='+encodeURIComponent(orderId),env.PUBLIC_BASE_URL).href;
 if(callbacks.successUrl!==expectedCallback||callbacks.cancelUrl!==expectedCallback||callbacks.expiredUrl!==expectedCallback)return null;
 if(String(checkout.status)!=='ACTIVE'||!Array.isArray(checkout.items)||!checkout.items.length)return null;
 const cents=checkout.items.reduce((sum,x)=>{
  const q=Number(x.quantity),v=Number(x.value);
  return Number.isSafeInteger(q)&&q>0&&Number.isFinite(v)&&v>0?sum+q*Math.round(v*100):NaN;
 },0);
 if(!Number.isSafeInteger(cents)||cents<1)return null;
 const d=env.PAGAMENTO_ARTISYS_DB;
 const row=await one(d,"SELECT * FROM orders WHERE id=? AND payment_provider='asaas' AND status='pending' AND checkout_state='verifying' AND checkout_id IS NULL AND checkout_url IS NULL",orderId);
 if(!row||row.amount_cents!==cents)return null;
 const checkoutId=String(checkout.id||''),link=checkoutUrlForId(env,checkoutId);
 const changed=await exec(d,"UPDATE orders SET checkout_id=?,checkout_url=?,checkout_state='ready',updated_at=? WHERE id=? AND status='pending' AND payment_provider='asaas' AND checkout_state='verifying' AND checkout_id IS NULL AND checkout_url IS NULL",checkoutId,link,now(),orderId);
 if(!changed.meta?.changes)return null;
 await audit(d,'checkout_recovered_from_webhook',orderId,{source:'CHECKOUT_CREATED',verifiedAmountCents:cents});
 return one(d,'SELECT * FROM orders WHERE id=?',orderId);
}
async function eventHandler(env,event){
 const d=env.PAGAMENTO_ARTISYS_DB,type=event.event_type,payload=JSON.parse(event.payload);
 const checkout=isObj(payload.checkout);
 let order=checkout.id?await one(d,'SELECT * FROM orders WHERE checkout_id=?',String(checkout.id)):null;
 if(!order&&type==='CHECKOUT_CREATED')order=await recoverOrphanCheckoutFromEvent(env,checkout);
 if(type==='CHECKOUT_PAID'){
  if(!order)throw Error('checkout_not_found');
  if(checkout.externalReference&&checkout.externalReference!==order.id)throw Error('reference_mismatch');
  const amounts=Array.isArray(checkout.items)?checkout.items.map(x=>Math.round(Number(x.value)*100)*Number(x.quantity)):null;
  if(amounts&&amounts.reduce((a,b)=>a+b,0)!==order.amount_cents)throw Error('checkout_value_mismatch');
  if(order.status!=='paid'){
   const proof=await verifyCheckoutPayment(env,fetch,order);
   if(!proof)throw Error('provider_not_confirmed');
   await markPaid(env,order,'asaas_webhook:'+event.id,proof);
  }
 }else if(type==='CHECKOUT_CREATED'){
  if(!order)throw Error('checkout_not_found');
 }else if(type==='CHECKOUT_CANCELED'||type==='CHECKOUT_EXPIRED'){
  if(!order)throw Error('checkout_not_found');
  // An external expiry is not authorization to revoke a paid order.
  await exec(d,"UPDATE orders SET status=?,checkout_state=?,updated_at=? WHERE id=? AND status='pending'",type==='CHECKOUT_EXPIRED'?'expired':'canceled',type==='CHECKOUT_EXPIRED'?'expired':'canceled',now(),order.id);
 }else if(type==='PAYMENT_REFUNDED'){
  const pid=String(isObj(payload.payment).id||'');
  const row=pid?await one(d,"SELECT * FROM orders WHERE provider_payment_id=? AND payment_provider='asaas'",pid):null;
  if(!row)throw Error('refund_order_missing');
  await verifyPaymentEvent(env,fetch,row,pid,['REFUNDED']);
  const changed=await exec(d,"UPDATE orders SET status='refunded',updated_at=? WHERE id=? AND status='paid'",now(),row.id);
  if(changed.meta?.changes)await enqueue(env,row,'revoke');
 }else if(type==='SUBSCRIPTION_CREATED'){
  const sub=isObj(payload.subscription),ref=String(sub.externalReference||'');
  const row=ref?await one(d,"SELECT * FROM orders WHERE id=? AND payment_provider='asaas'",ref):null;
  if(!row)throw Error('subscription_owner_not_found');
  if(sub.id)await exec(d,'UPDATE orders SET subscription_id=?,updated_at=? WHERE id=?',String(sub.id),now(),row.id);
 }else if(type==='PAYMENT_RECEIVED'||type==='PAYMENT_CONFIRMED'){
  const incoming=isObj(payload.payment),sub=String(incoming.subscription||''),pid=String(incoming.id||'');
  const row=sub?await one(d,"SELECT * FROM orders WHERE subscription_id=? AND sale_type!='one_time' AND payment_provider='asaas'",sub):null;
  if(row&&row.status==='paid'&&pid!==row.provider_payment_id){
   await verifyPaymentEvent(env,fetch,row,pid,['RECEIVED','CONFIRMED','RECEIVED_IN_CASH']);
   await enqueue(env,row,'renew:'+pid);
  }
 }
}
async function queueWorker(env){
 const d=env.PAGAMENTO_ARTISYS_DB,clock=Date.now(),stamp=now();
 const events=await rows(d,"SELECT * FROM provider_events WHERE (status IN ('received','failed') AND next_attempt_at<=?) OR (status='processing' AND locked_at<?) ORDER BY received_at LIMIT 20",clock,clock-120000);
 for(const item of events){
  const lease=await exec(d,"UPDATE provider_events SET status='processing',locked_at=? WHERE id=? AND ((status IN ('received','failed') AND next_attempt_at<=?) OR (status='processing' AND locked_at<?))",clock,item.id,clock,clock-120000);
  if(!lease.meta?.changes)continue;
  try{
   await eventHandler(env,item);
   await exec(d,"UPDATE provider_events SET status='processed',last_error=NULL,processed_at=?,locked_at=0 WHERE id=?",now(),item.id);
  }catch(e){
   const n=item.attempts+1;
   await exec(d,"UPDATE provider_events SET status='failed',attempts=?,last_error=?,next_attempt_at=?,locked_at=0 WHERE id=?",n,String(e.message).slice(0,250),Date.now()+Math.min(3600000,30000*2**Math.min(n,6)),item.id);
  }
 }
 const jobs=await rows(d,"SELECT * FROM fulfillments WHERE (status IN ('pending','failed') AND next_attempt_at<=?) OR (status='processing' AND locked_at<?) ORDER BY created_at LIMIT 20",Date.now(),Date.now()-120000);
 for(const job of jobs){
  const lease=await exec(d,"UPDATE fulfillments SET status='processing',locked_at=? WHERE id=? AND ((status IN ('pending','failed') AND next_attempt_at<=?) OR (status='processing' AND locked_at<?))",Date.now(),job.id,Date.now(),Date.now()-120000);
  if(!lease.meta?.changes)continue;
  try{await deliver(env,job);}catch(e){
   const n=job.attempts+1;
   await exec(d,"UPDATE fulfillments SET status='failed',attempts=?,last_error=?,next_attempt_at=?,locked_at=0,updated_at=? WHERE id=?",n,String(e.message).slice(0,250),Date.now()+Math.min(3600000,30000*2**Math.min(n,6)),now(),job.id);
  }
 }
}
// Confirmação sem webhook: o próprio serviço pergunta ao Mercado Pago (ou ao Asaas, em pedidos antigos).
// updated_at marca a última consulta; por isso o pedido consultado vai para o fim da fila.
const RECONCILE_BATCH=12;
const RECONCILE_LEASE_MS=20000;
// Checkout vale 60 minutos; a folga cobre cartão em análise antes de encerrar o pedido.
const RECONCILE_GIVE_UP_MS=3*24*60*60*1000;
const reconcilable="payment_provider IN ('asaas','mercadopago') AND checkout_id IS NOT NULL AND status='pending'";
const verifyPayment=(env,row)=>row.payment_provider==='mercadopago'?verifyLinkPayment(env,row):verifyCheckoutPayment(env,fetch,row);
async function reconcileOrder(env,row,origin){
 const d=env.PAGAMENTO_ARTISYS_DB,clock=Date.now();
 // Reserva atômica: página do pedido e rotina agendada não consultam o provedor ao mesmo tempo.
 const lease=await exec(d,"UPDATE orders SET updated_at=? WHERE id=? AND "+reconcilable+" AND updated_at<=?",new Date(clock).toISOString(),row.id,new Date(clock-RECONCILE_LEASE_MS).toISOString());
 if(!lease.meta?.changes)return false;
 const proof=await verifyPayment(env,row);
 if(proof){await markPaid(env,row,origin,proof);return true;}
 if(clock-Date.parse(row.created_at)>RECONCILE_GIVE_UP_MS){
  const closed=await exec(d,"UPDATE orders SET status='expired',checkout_state='expired',updated_at=? WHERE id=? AND "+reconcilable,now(),row.id);
  if(closed.meta?.changes)await audit(d,'checkout_closed_unpaid',row.id,{origin});
 }
 return false;
}
// Estorno: cada compra paga pelo Mercado Pago é conferida uma vez por dia durante 120 dias.
const REFUND_BATCH=5,DAY_MS=24*60*60*1000,REFUND_WINDOW_MS=120*DAY_MS;
async function reconcileRefunds(env){
 if(!mercadoPagoReady(env))return;
 const d=env.PAGAMENTO_ARTISYS_DB,clock=Date.now(),iso=ms=>new Date(ms).toISOString();
 const due=await rows(d,"SELECT * FROM orders WHERE payment_provider='mercadopago' AND status='paid' AND created_at>? AND updated_at<? ORDER BY updated_at LIMIT "+REFUND_BATCH,iso(clock-REFUND_WINDOW_MS),iso(clock-DAY_MS));
 for(const row of due){
  try{
   await exec(d,"UPDATE orders SET updated_at=? WHERE id=? AND status='paid'",iso(clock),row.id);
   if(!await paymentReversed(env,row))continue;
   const changed=await exec(d,"UPDATE orders SET status='refunded',updated_at=? WHERE id=? AND status='paid'",now(),row.id);
   if(!changed.meta?.changes)continue;
   await enqueue(env,row,'revoke');await enqueue(env,row,'notify-refund');
   await audit(d,'payment_reversed',row.id,{provider:'mercadopago'});
  }catch(e){console.error('refund check failed',{orderId:row.id,error:String(e.message).slice(0,100)});}
 }
}
async function reconcilePending(env){
 const pending=await rows(env.PAGAMENTO_ARTISYS_DB,"SELECT * FROM orders WHERE "+reconcilable+" ORDER BY updated_at LIMIT "+RECONCILE_BATCH);
 for(const row of pending){
  try{await reconcileOrder(env,row,'scheduled_reconciliation');}
  catch(e){console.error('payment reconciliation failed',{orderId:row.id,error:String(e.message).slice(0,100)});}
 }
}
// Falha no lembrete não pode atrasar a entrega de quem já pagou.
async function remindPending(env){
 const d=env.PAGAMENTO_ARTISYS_DB;
 try{await sendReminders(env,d,{
  settle:order=>reconcileOrder(env,order,'before_reminder'),
  audit:(kind,id,details)=>audit(d,kind,id,details),
  // O código vai só no e-mail do comprador e depois do #, que o navegador não envia ao servidor.
  access:async id=>{const secret=accessSecret();await exec(d,'INSERT INTO order_recoveries(id,order_id,access_hash,created_at) VALUES(?,?,?,?)',uuid(),id,await digest(secret),now());return secret;}
 });}catch(e){console.error('purchase reminders failed',String(e.message).slice(0,120));}
}
function cors(req,env){
 const origin=req.headers.get('origin');
 const allowed=String(env.PUBLIC_ORIGINS||'').split(',').map(x=>x.trim());
 return origin&&allowed.includes(origin)?{'access-control-allow-origin':origin,'vary':'Origin','access-control-allow-headers':'authorization,content-type,idempotency-key','access-control-allow-methods':'GET,POST,OPTIONS'}:{};
}
async function process(request,env,ctx){
 const path=new URL(request.url).pathname,method=request.method,d=env.PAGAMENTO_ARTISYS_DB,headers=cors(request,env);
 const allowedOrigin=!request.headers.get('origin')||request.headers.get('origin')===new URL(request.url).origin||Object.keys(headers).length>0;
 const send=(data,status=200)=>json(data,status,headers);
 if(method==='OPTIONS')return new Response(null,{status:allowedOrigin?204:403,headers});
 if(method==='GET'&&path==='/healthz'){
  await initialize(env);
  const count=await one(d,"SELECT COUNT(*) AS total FROM offers WHERE id IN ("+CATALOG_DRAFTS.map(()=>'?').join(',')+")",...CATALOG_DRAFTS.map(x=>x.id));
  return send({ok:true,service:'Pagamento ArtiSys',storage:'cloudflare-d1',mercadoPagoConfigured:mercadoPagoReady(env),gatewayConfigured:!!env.ASAAS_API_KEY,asaasPixEnabled:env.ASAAS_PIX_ENABLED!=='false',manualPixConfigured:!!env.MANUAL_PIX_KEY,paymentsEnabled:env.PAYMENTS_ENABLED==='true',catalogDraftsLoaded:Number(count?.total||0)===67,releaseSyncAuth:'github-oidc-v2',devkitSyncAuth:'github-oidc-devkits-v1'});
 }
 if(method==='GET'&&['/','/admin','/comprar','/pedido','/precificar','/precificador','/assets/style.css','/assets/admin.css','/assets/admin.js','/assets/checkout.js','/assets/checkout.css','/assets/precificador.css','/assets/precificador.js','/assets/precificador-engine.js'].includes(path)||method==='GET'&&/^\/assets\/checkout\/[a-z0-9-]+\.(webp|woff2|jpg|png)$/.test(path)){
  const home=checkoutBase(env),here=new URL(request.url);
  if(home&&path==='/comprar'&&here.host!==home.host)return Response.redirect(new URL('/comprar'+here.search,home).href,302);
  const asset=['/','/comprar','/pedido'].includes(path)?'/checkout.html':path==='/admin'?'/admin.html':['/precificar','/precificador'].includes(path)?'/precificador.html':path.replace('/assets/','/');
  const url=new URL(request.url);url.pathname=asset;url.search='';
  return env.PAGAMENTO_ARTISYS_ASSETS.fetch(new Request(url.toString(),{method:'GET'}));
 }
 if(!path.startsWith('/v1/'))return send({error:'not_found'},404);
 await initialize(env);
 if(path===pdvBillingStatusPath)return pdvBillingStatus(request,env,id=>one(d,'SELECT o.product_id,o.status,o.checkout_state,o.fulfillment_status,b.binding FROM orders o LEFT JOIN order_buyer_bindings b ON b.order_id=o.id WHERE o.id=?',id));
 if(method==='GET'&&path==='/v1/catalog')return json({offers:(await rows(d,"SELECT id,product_id,name,description,price_cents,currency,sale_type,delivery_mode FROM offers WHERE active=1 ORDER BY name")).filter(x=>!RETIRED_OFFERS.has(x.id)).map(x=>({id:x.id,productId:x.product_id,name:x.name,description:x.description,priceCents:x.price_cents,currency:x.currency,saleType:x.sale_type,deliveryMode:x.delivery_mode,variants:systemVariants(x.id)}))},200,{'access-control-allow-origin':'*'});
 if(method==='POST'&&path==='/v1/orders'){
  if(!allowedOrigin)throw fail('origin_not_allowed',403);
  const v=isObj(await read(request)),email=String(v.email||'').trim().toLowerCase(),name=String(v.name||'').trim().slice(0,120);
  const idem=String(request.headers.get('idempotency-key')||v.idempotencyKey||'');
  if(!validEmail(email)||!validId(v.offerId)||idem.length<16||idem.length>120)throw fail('invalid_order');
  const offer=RETIRED_OFFERS.has(v.offerId)?null:await one(d,'SELECT * FROM offers WHERE id=? AND active=1',v.offerId);
  if(!offer)throw fail('offer_not_available',404);
  if(!validPdvSaasOffer(offer.id,offer.product_id,offer.sale_type,offer.delivery_mode,offer.artifact_name))throw fail('pdv_total_offer_contract_invalid',409);
  let buyerBinding=null;
  try{buyerBinding=bindingForOffer(offer.product_id,offer.delivery_mode,v.buyerBinding);}
  catch(e){throw fail(e.message,400);}
  const existing=await one(d,'SELECT id FROM orders WHERE customer_email=? AND idem_key=?',email,idem);
  if(existing)throw fail('idempotency_key_already_used',409);
  const code=String(v.couponCode||'').trim().toUpperCase(),discount=code?await activeCoupon(d,code):null;
  if(code&&!discount)throw fail('invalid_coupon');
  let chosenArtifact=offer.artifact_name;
  if(offer.delivery_mode==='download'){
   let resolved;try{resolved=resolveOrderArtifact(offer,v.variantId||null);}catch(e){throw fail(e.message,400);}
   const approvals=new Set((await rows(d,'SELECT artifact_name FROM release_approvals')).map(x=>x.artifact_name));
   if(isDevkit(resolved.release)&&!approvals.has(resolved.artifactName))throw fail('license_review_pending',409);
   const checked=await verifyStoredRelease(env,resolved.release);
   if(!checked.verified||resolved.release.outdated)throw fail('artifact_not_verified',409);
   chosenArtifact=resolved.artifactName;
  }else if(v.variantId)throw fail('invalid_variant',400);
  const price=priceWith(offer.price_cents,discount);
  const secret=accessSecret();
  const id=uuid(),t=now();
  try{
   const orderInsert=query(d,"INSERT INTO orders(id,offer_id,product_id,customer_email,customer_name,amount_cents,original_amount_cents,coupon_code,currency,sale_type,delivery_mode,artifact_name,access_hash,idem_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    id,offer.id,offer.product_id,email,name,price,offer.price_cents,code||null,offer.currency,offer.sale_type,offer.delivery_mode,chosenArtifact,await digest(secret),idem,t,t);
   if(buyerBinding)await d.batch([orderInsert,query(d,'INSERT INTO order_buyer_bindings(order_id,binding) VALUES(?,?)',id,buyerBinding)]);
   else await orderInsert.run();
  }catch(e){if(String(e.message).includes('UNIQUE'))throw fail('idempotency_key_already_used',409);throw e;}
  return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',id)),orderAccessToken:secret},201);
 }
 if(method==='POST'&&path==='/v1/coupons/check'){
  if(!allowedOrigin)throw fail('origin_not_allowed',403);
  const v=isObj(await read(request)),code=String(v.code||'').trim().toUpperCase().slice(0,60);
  const offer=!validId(v.offerId)||RETIRED_OFFERS.has(v.offerId)?null:await one(d,'SELECT * FROM offers WHERE id=? AND active=1',v.offerId);
  if(!offer)throw fail('offer_not_available',404);
  const discount=code?await activeCoupon(d,code):null;
  if(!discount)throw fail('invalid_coupon');
  return send({code,percentOff:discount.percent_off,originalCents:offer.price_cents,priceCents:priceWith(offer.price_cents,discount)});
 }
 const recover=path.match(/^\/v1\/orders\/([a-f0-9-]{36})\/recover$/);
 if(recover&&method==='POST'){
  if(!allowedOrigin)throw fail('origin_not_allowed',403);
  const email=String(isObj(await read(request)).email||'').trim().toLowerCase();
  if(!validEmail(email))throw fail('invalid_email');
  return send(await recoverOrder(d,recover[1],email));
 }
 const ord=path.match(/^\/v1\/orders\/([a-f0-9-]{36})(?:\/(checkout|download))?$/);
 if(ord){
  let formCode=null;
  if(method==='POST'&&ord[2]==='download'){
   if(!allowedOrigin||Number(request.headers.get('content-length')||0)>1000)throw fail('invalid_download_request',403);
   if(!String(request.headers.get('content-type')||'').startsWith('application/x-www-form-urlencoded'))throw fail('invalid_download_request',400);
   const raw=await request.text();if(raw.length>1000)throw fail('invalid_download_request',413);
   formCode=new URLSearchParams(raw).get('accessCode')||'';
   if(!/^[a-f0-9]{64}$/.test(formCode))throw fail('invalid_download_request',403);
  }
  const row=await authorizedOrder(request,env,ord[1],formCode||headerToken(request));
  if(method==='GET'&&!ord[2]){
   if(!['asaas','mercadopago'].includes(row.payment_provider)||row.status!=='pending'||!row.checkout_id)return send({order:await customerOrder(d,row)});
   // Falha do provedor não pode derrubar a consulta: a rotina agendada tenta de novo.
   try{if(await reconcileOrder(env,row,'order_page'))await queueWorker(env);}
   catch(e){console.error('payment reconciliation failed',{orderId:row.id,error:String(e.message).slice(0,100)});}
   return send({order:await customerOrder(d,await one(d,'SELECT * FROM orders WHERE id=?',row.id))});
  }
  if((method==='GET'||method==='POST')&&ord[2]==='download'){
   const release=artifactForPaidOrder(row);
   if(row.status!=='paid'||row.fulfillment_status!=='delivered'||row.delivery_mode!=='download'||!release)throw fail('download_not_ready',409);
   const checked=await verifyStoredRelease(env,release);
   if(!checked.verified)throw fail('artifact_not_verified',409);
   const object=await env.PAGAMENTO_ARTISYS_ARQUIVOS.get(release.key);
   if(!object)throw fail('artifact_missing',404);
   return new Response(object.body,{headers:{...headers,'content-type':'application/octet-stream','content-disposition':'attachment; filename="'+release.fileName+'"','cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'}});
  }
  if(method==='POST'&&ord[2]==='checkout'){
   if(!allowedOrigin)throw fail('origin_not_allowed',403);
   if(env.PAYMENTS_ENABLED!=='true')throw fail('payments_not_enabled',503);
   const v=isObj(await read(request)),provider=String(v.provider||''),paymentMethod=String(v.paymentMethod||'default');
   if(!['default','credit_card'].includes(paymentMethod))throw fail('invalid_payment_method');
   if(!['mercadopago','asaas','manual_pix'].includes(provider))throw fail('invalid_provider');
   if(row.status!=='pending'||['canceled','expired'].includes(row.checkout_state))throw fail('order_not_payable',409);
   if(row.payment_provider&&row.payment_provider!==provider)throw fail('provider_selected',409);
   if(row.checkout_state==='creating'||row.checkout_state==='verifying')throw fail('checkout_requires_reconciliation',409);
   if(row.checkout_url)return send({order:publicOrder(row),checkoutUrl:row.checkout_url});
   if(provider==='manual_pix'){
    if(!env.MANUAL_PIX_KEY||row.sale_type!=='one_time')throw fail('manual_pix_unavailable',503);
    await exec(d,"UPDATE orders SET payment_provider='manual_pix',checkout_state='awaiting_manual_payment',updated_at=? WHERE id=?",now(),row.id);
    return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',row.id)),manualPixKey:env.MANUAL_PIX_KEY,notice:'Confirmação administrativa obrigatória.'});
   }
   if(provider==='mercadopago'){
    if(!mercadoPagoReady(env))throw fail('mercadopago_not_configured',503);
    const taken=await exec(d,"UPDATE orders SET payment_provider='mercadopago',checkout_state='creating',updated_at=? WHERE id=? AND status='pending' AND checkout_state='not_started'",now(),row.id);
    if(!taken.meta?.changes)throw fail('checkout_in_progress',409);
    try{
     const offer=await one(d,'SELECT * FROM offers WHERE id=?',row.offer_id);
     const home=checkoutBase(env),base=home&&home.host===new URL(request.url).host?home.origin:env.PUBLIC_BASE_URL;
     const link=await createPaymentLink(env,row,offer,base);
     const persisted=await exec(d,"UPDATE orders SET checkout_id=?,checkout_url=?,checkout_state='ready',updated_at=? WHERE id=? AND checkout_state='creating' AND status='pending'",link.id,link.link,now(),row.id);
     if(!persisted.meta?.changes)throw Error('checkout_store_not_confirmed');
     return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',row.id)),checkoutUrl:link.link});
    }catch(e){
     // Criar link não cobra ninguém, e o comprador ainda não recebeu nenhum: pode tentar de novo no mesmo pedido.
     await exec(d,"UPDATE orders SET payment_provider=NULL,checkout_state='not_started',updated_at=? WHERE id=? AND checkout_state='creating' AND status='pending'",now(),row.id);
     await audit(d,'checkout_rejected',row.id,{provider,code:String(e.message).slice(0,90),action:'retry_allowed'});
     throw fail('mercadopago_unavailable',502);
    }
   }
   if(!env.ASAAS_API_KEY||!env.ASAAS_WEBHOOK_TOKEN||!env.PUBLIC_BASE_URL)throw fail('asaas_not_configured',503);
   const publicUri=new URL(env.PUBLIC_BASE_URL);
   if(publicUri.protocol!=='https:')throw fail('public_url_not_https',503);
   const taken=await exec(d,"UPDATE orders SET payment_provider='asaas',checkout_state='creating',updated_at=? WHERE id=? AND status='pending' AND (checkout_state='not_started')",now(),row.id);
   if(!taken.meta?.changes)throw fail('checkout_in_progress',409);
   try{
    const offer=await one(d,'SELECT * FROM offers WHERE id=?',row.offer_id);
    const checkout=await createCheckout(env,fetch,{...row,payment_provider:'asaas'},offer,paymentMethod);
    const persisted=await exec(d,"UPDATE orders SET checkout_id=?,checkout_url=?,checkout_state='ready',updated_at=? WHERE id=? AND checkout_state='creating' AND checkout_id IS NULL AND status='pending'",checkout.id,checkout.link,now(),row.id);
    if(!persisted.meta?.changes)throw Error('checkout_store_not_confirmed');
    const saved=await one(d,'SELECT * FROM orders WHERE id=?',row.id);
    if(saved.checkout_id!==checkout.id||saved.checkout_url!==checkout.link||saved.checkout_state!=='ready')throw Error('checkout_store_inconsistent');
    return send({order:publicOrder(saved),checkoutUrl:checkout.link});
   }catch(e){
    if(e instanceof AsaasValidationRejection){
     // Rejeição explícita da API: nenhum checkout foi criado no Asaas.
     // Permite reutilizar este pedido, sem criar outra cobrança.
     const rollback=await exec(d,"UPDATE orders SET payment_provider=NULL,checkout_state='not_started',updated_at=? WHERE id=? AND checkout_state='creating' AND checkout_id IS NULL AND status='pending'",now(),row.id);
     if(rollback.meta?.changes){
      await audit(d,'checkout_rejected',row.id,{code:e.message,httpStatus:e.httpStatus,action:'retry_allowed'});
      throw fail(e.message,409);
     }
    }
    // Rede/timeout/5xx ou estado alterado: continuar com a conciliação segura.
    await exec(d,"UPDATE orders SET checkout_state='verifying',updated_at=? WHERE id=? AND checkout_state='creating' AND status='pending'",now(),row.id);
    await audit(d,'checkout_inconclusive',row.id,{reason:String(e.message).slice(0,90)});
    throw fail('checkout_requires_reconciliation',502);
   }
  }
 }
 if(method==='GET'&&path==='/v1/customer/purchases'){
  const h=await digest(headerToken(request)),order=await one(d,'SELECT * FROM orders WHERE access_hash=?',h);
  if(!order)throw fail('unauthorized',401);
  return send({purchases:[publicOrder(order)]});
 }
 if(method==='POST'&&path==='/v1/webhooks/asaas'){
  if(!env.ASAAS_WEBHOOK_TOKEN||env.ASAAS_WEBHOOK_TOKEN.length<32)throw fail('webhook_not_configured',503);
  if(!await safeEqual(request.headers.get('asaas-access-token'),env.ASAAS_WEBHOOK_TOKEN))throw fail('unauthorized',401);
  const v=isObj(await read(request));
  if(typeof v.id!=='string'||v.id.length>200||!v.id||typeof v.event!=='string'||!v.event)throw fail('invalid_event');
  await exec(d,"INSERT OR IGNORE INTO provider_events(id,event_type,payload,received_at) VALUES(?,?,?,?)",v.id,v.event,JSON.stringify(v),now());
  ctx.waitUntil(queueWorker(env).catch(e=>console.error('queue_error',String(e.message).slice(0,80))));
  return send({received:true});
 }
 if(path.startsWith('/v1/admin/')){
  const releaseRoute=path==='/v1/admin/system-releases'||path.startsWith('/v1/admin/system-releases/');
  const devkitRoute=path==='/v1/admin/devkit-releases'||path.startsWith('/v1/admin/devkit-releases/');
  // Signed OIDC is scoped to its exact workflow AND endpoint; financial admin still needs ADMIN_TOKEN.
  const githubVerified=releaseRoute
   ? await verifyReleaseGithubOidc(request,fetch)
   : devkitRoute ? await verifyReleaseGithubOidc(request,fetch,Math.floor(Date.now()/1000),'devkits') : false;
  if(!githubVerified)await admin(request,env);
  if(releaseRoute)return systemReleaseAdmin(request,env,{githubVerified});
  if(devkitRoute)return devkitReleaseAdmin(request,env,{githubVerified});
  if(path.startsWith('/v1/admin/pdv/')){
   if(!allowedOrigin)throw fail('origin_not_allowed',403);
   const suffix=path.slice('/v1/admin/pdv/'.length);
   if(method==='GET'&&suffix==='status')return send({configured:Boolean(env.PDV_TOTAL_PLATFORM_URL&&env.ARTISYS_PLATFORM_BRIDGE_SECRET?.length>=32)});
   if(method==='GET'&&['summary','tenants','audit','telemetry'].includes(suffix))
    return forwardPdvPlatformAdmin(env,{action:suffix});
   if(method==='POST'&&suffix==='approve'){
    const data=isObj(await read(request));
    return forwardPdvPlatformAdmin(env,{action:'approve',tenantId:data.tenantId});
   }
   if(method==='POST'&&suffix==='bootstrap'){
    const data=isObj(await read(request));
    return forwardPdvPlatformAdmin(env,{action:'bootstrap',data});
   }
   if(method==='POST'&&suffix==='owner-license'){
    const data=isObj(await read(request));
    return forwardPdvPlatformAdmin(env,{action:'owner-license',data});
   }
   if(method==='POST'&&suffix==='revoke-license'){
    const data=isObj(await read(request));
    return forwardPdvPlatformAdmin(env,{action:'revoke-license',tenantId:data.tenantId});
   }
   return send({error:'pdv_platform_action_denied'},403);
  }
  if(method==='GET'&&path==='/v1/admin/asaas/diagnostic')return send(await diagnoseAsaas(env,fetch));
  if(method==='GET'&&path==='/v1/admin/summary'){
   const summary=await one(d,"SELECT count(*) AS orders,coalesce(sum(CASE WHEN status='paid' THEN amount_cents ELSE 0 END),0) AS receivedCents,sum(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,sum(CASE WHEN status='refunded' THEN 1 ELSE 0 END) AS refunded FROM orders");
   const broken=await one(d,"SELECT count(*) AS count FROM provider_events WHERE status='failed'");
   let connections={};try{connections=isObj(JSON.parse(env.PRODUCT_CONNECTORS_JSON||'{}'));}catch{}
   return send({summary:{...summary,failedEvents:broken.count},integrations:Object.entries(connections).map(([productId,x])=>({productId,configured:!!(x?.url&&x?.secret)}))});
  }
  if(method==='GET'&&path==='/v1/admin/offers'){
    const existing=await rows(d,'SELECT * FROM offers ORDER BY updated_at DESC LIMIT 200');
    return send({offers:existing.map(x=>({...x,category:offerCategory(x)})),templates:commercialTemplatesPending(existing)});
   }
  if(method==='GET'&&path==='/v1/admin/offer-readiness'){
   const all=await rows(d,'SELECT * FROM offers ORDER BY name');
   const approved=new Set((await rows(d,'SELECT artifact_name FROM release_approvals')).map(x=>x.artifact_name));
   const result=await Promise.all(all.map(async o=>({id:o.id,name:o.name,active:!!o.active,deliveryMode:o.delivery_mode,priceCents:o.price_cents,
    ...(o.delivery_mode==='download'?await downloadReadiness(env,o,approved):{ready:false,reason:'delivery_not_download',variants:[]})})));
   return send({offers:result,paymentsEnabled:env.PAYMENTS_ENABLED==='true',
    asaasConfigured:!!(env.ASAAS_API_KEY&&env.ASAAS_WEBHOOK_TOKEN&&env.PUBLIC_BASE_URL),
    mercadoPagoConfigured:mercadoPagoReady(env),manualPixConfigured:!!env.MANUAL_PIX_KEY,licensesApproved:approved.size});
  }
  if(method==='POST'&&path==='/v1/admin/prepare-download-offers'){
   const results=await prepareSystemDrafts(d);
   return send({results,published:false,paymentsEnabled:env.PAYMENTS_ENABLED==='true'});
  }
  if(method==='POST'&&path==='/v1/admin/review-devkit-license'){
   const data=isObj(await read(request)),file=String(data.artifactName||''),kit=KITS_BY_ARTIFACT.get(file);
   if(!kit||kit.outdated)throw fail('kit_license_review_unavailable',409);
   if(data.approved===true){
    if(data.confirm!=='CONFIRMO LICENCAS E DOCUMENTACAO'||data.licensesChecked!==true||data.documentationChecked!==true)
     throw fail('license_review_confirmation_required',400);
    const verified=await verifyStoredRelease(env,kit);
    if(!verified.verified)throw fail('artifact_not_verified',409);
    await exec(d,"INSERT INTO release_approvals(artifact_name,approved_at,review_note) VALUES(?,?,?) ON CONFLICT(artifact_name) DO UPDATE SET approved_at=excluded.approved_at,review_note=excluded.review_note",file,now(),'revisao explicita do operador');
   }else if(data.approved===false){
    await exec(d,'DELETE FROM release_approvals WHERE artifact_name=?',file);
   }else throw fail('invalid_approval_action');
   await audit(d,'license_review',file,{approved:data.approved});
   return send({artifactName:file,approved:data.approved,published:false});
  }

  if(method==='GET'&&path==='/v1/admin/catalog-drafts/status'){
   const ids=CATALOG_DRAFTS.map(x=>x.id),existing=await rows(d,"SELECT id,active,price_cents,product_id FROM offers WHERE id IN ("+ids.map(()=>'?').join(',')+")",...ids);
   const dbById=new Map(existing.map(x=>[x.id,x]));
   return send({expected:CATALOG_DRAFTS.length,present:existing.length,missing:ids.filter(id=>!dbById.has(id)).length,published:existing.filter(x=>x.active===1).length,changed:CATALOG_DRAFTS.filter(x=>{const old=dbById.get(x.id);return old&&(old.price_cents!==x.priceCents||old.product_id!==x.productId);}).length});
  }
  if(method==='POST'&&path==='/v1/admin/catalog-drafts/import'){
   const result=await insertMissingCatalogDrafts(d);
   await audit(d,'catalog_draft_import',CATALOG_SOURCE,result);
   return send(result);
  }

  if(method==='POST'&&path==='/v1/admin/offers'){
   const v=isObj(await read(request)),id=String(v.id||''),pid=String(v.productId||''),price=Number(v.priceCents),sale=String(v.saleType||'one_time'),delivery=String(v.deliveryMode||'manual'),artifact=v.artifactName||null;
   if(!validId(id)||!validId(pid)||!String(v.name||'').trim()||!Number.isInteger(price)||price<1||price>100000000||!['one_time','monthly','yearly'].includes(sale)||!['manual','download','webhook'].includes(delivery)||(artifact&&!validArtifact(artifact)))throw fail('invalid_offer');
   if(isUnpublishedHubCourse(pid))throw fail('unpublished_hub_course',409);
   if(!validPdvSaasOffer(id,pid,sale,delivery,artifact))throw fail('pdv_total_offer_contract_invalid',409);
   if(v.active){
    if(env.PAYMENTS_ENABLED!=='true')throw fail('payments_not_enabled',409);
    if(!(mercadoPagoReady(env)||env.MANUAL_PIX_KEY||(env.ASAAS_API_KEY&&env.ASAAS_WEBHOOK_TOKEN&&env.PUBLIC_BASE_URL)))
     throw fail('payment_provider_not_configured',409);
    if(delivery==='download'){
     const offer={id,product_id:pid,delivery_mode:delivery,artifact_name:artifact,price_cents:price};
     const approved=new Set((await rows(d,'SELECT artifact_name FROM release_approvals')).map(x=>x.artifact_name));
     const checked=await downloadReadiness(env,offer,approved);
     if(!checked.ready)throw fail(checked.reason||'download_not_ready',409);
    }
    if(delivery==='webhook'){
     const target=connectorFor(env,pid);
     if(!target.url||!target.secret)throw fail('connector_missing',409);
    }
   }
   await exec(d,"INSERT INTO offers(id,product_id,name,description,price_cents,currency,sale_type,delivery_mode,artifact_name,active,created_at,updated_at) VALUES(?,?,?,?,?,'BRL',?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,description=excluded.description,price_cents=excluded.price_cents,sale_type=excluded.sale_type,delivery_mode=excluded.delivery_mode,artifact_name=excluded.artifact_name,active=excluded.active,updated_at=excluded.updated_at",
    id,pid,String(v.name).trim().slice(0,140),String(v.description||'').slice(0,500),price,sale,delivery,artifact,v.active?1:0,now(),now());
   return send({offer:await one(d,'SELECT * FROM offers WHERE id=?',id)});
  }
  if(method==='GET'&&path==='/v1/admin/coupons')return send({coupons:await rows(d,'SELECT * FROM coupons ORDER BY created_at DESC LIMIT 200')});
  if(method==='POST'&&path==='/v1/admin/coupons'){
   const v=isObj(await read(request)),code=String(v.code||'').toUpperCase().trim(),pct=Number(v.percentOff);
   if(!/^[A-Z0-9_-]{3,30}$/.test(code)||!Number.isInteger(pct)||pct<1||pct>90)throw fail('invalid_coupon');
   await exec(d,"INSERT INTO coupons(code,percent_off,active,created_at) VALUES(?,?,?,?) ON CONFLICT(code) DO UPDATE SET percent_off=excluded.percent_off,active=excluded.active",code,pct,v.active===false?0:1,now());
   return send({coupon:await one(d,'SELECT * FROM coupons WHERE code=?',code)});
  }
  if(method==='GET'&&path==='/v1/admin/orders')return send({orders:(await rows(d,'SELECT * FROM orders ORDER BY created_at DESC LIMIT 200')).map(x=>({...publicOrder(x),customerEmail:x.customer_email,customerName:x.customer_name}))});
  if(method==='GET'&&path==='/v1/admin/events')return send({events:await rows(d,'SELECT id,event_type,status,attempts,last_error,received_at,processed_at FROM provider_events ORDER BY received_at DESC LIMIT 200')});
  if(method==='GET'&&path==='/v1/admin/fulfillments')return send({fulfillments:await rows(d,'SELECT id,order_id,action,status,attempts,last_error,updated_at FROM fulfillments ORDER BY created_at DESC LIMIT 200')});
  const action=path.match(/^\/v1\/admin\/orders\/([a-f0-9-]{36})\/(confirm-manual|deliver-manual|reconcile|rotate-access)$/);
  if(method==='POST'&&action){
   const row=await one(d,'SELECT * FROM orders WHERE id=?',action[1]);if(!row)throw fail('order_not_found',404);
   if(action[2]==='rotate-access'){
    if(row.status!=='paid')throw fail('paid_order_required',409);
    const fresh=Array.from(crypto.getRandomValues(new Uint8Array(32))).map(v=>v.toString(16).padStart(2,'0')).join('');
    await exec(d,'UPDATE orders SET access_hash=?,updated_at=? WHERE id=?',await digest(fresh),now(),row.id);
    await audit(d,'customer_access_rotated',row.id,{operator:'admin',previousAccessRevoked:true});
    return send({orderId:row.id,orderAccessToken:fresh,oneTimeDisplay:true});
   }
   if(action[2]==='confirm-manual'){
    if(row.payment_provider!=='manual_pix'||row.status!=='pending')throw fail('manual_payment_not_pending',409);
    await markPaid(env,row,'manual_admin');ctx.waitUntil(queueWorker(env));return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',row.id))});
   }
   if(action[2]==='deliver-manual'){
    if(row.status!=='paid'||row.delivery_mode!=='manual')throw fail('manual_delivery_denied',409);
    await exec(d,"UPDATE fulfillments SET status='delivered',updated_at=? WHERE order_id=? AND action='activate'",now(),row.id);
    await exec(d,"UPDATE orders SET fulfillment_status='delivered',updated_at=? WHERE id=?",now(),row.id);
    return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',row.id))});
   }
   if(action[2]==='reconcile'){
    if(!['asaas','mercadopago'].includes(row.payment_provider)||!row.checkout_id)throw fail('checkout_missing',409);
    const proof=await verifyPayment(env,row);
    if(proof&&row.status==='pending'){await markPaid(env,row,'admin_reconcile',proof);ctx.waitUntil(queueWorker(env));}
    return send({order:publicOrder(await one(d,'SELECT * FROM orders WHERE id=?',row.id)),providerStatus:proof?.status||'PENDING'});
   }
  }
  const replay=path.match(/^\/v1\/admin\/(events|fulfillments)\/([^/]+)\/replay$/);
  if(method==='POST'&&replay){
   const id=decodeURIComponent(replay[2]);
   const table=replay[1]==='events'?'provider_events':'fulfillments';
   await exec(d,"UPDATE "+table+" SET status=?,next_attempt_at=0,last_error=NULL WHERE id=?",table==='provider_events'?'received':'pending',id);
   ctx.waitUntil(queueWorker(env));return send({accepted:true},202);
  }
 }
 return send({error:'not_found'},404);
}
export default {
 async fetch(request,env,ctx){
  try{return await process(request,env,ctx);}
  catch(e){console.error('payment_api_error',String(e.message).slice(0,130));return json({error:e.status?e.message:'internal_error'},e.status||500,cors(request,env));}
 },
 async scheduled(event,env,ctx){
  ctx.waitUntil((async()=>{await initialize(env);await reconcilePending(env);await reconcileRefunds(env);await remindPending(env);await queueWorker(env);})().catch(e=>console.error('scheduled_error',String(e.message).slice(0,120))));
  ctx.waitUntil((async()=>{await initialize(env);await initialCatalogImport(env);await prepareSystemDrafts(env.PAGAMENTO_ARTISYS_DB);const publication=await publishVerifiedSystems(env);if(publication.published)console.info('four_system_offers_published',publication.ids.join(','));else if(!['already_published','payments_not_enabled'].includes(publication.reason))console.info('four_system_offers_waiting',publication.reason);})().catch(e=>console.error('catalog_seed_error',String(e.message).slice(0,120))));
 }
};
