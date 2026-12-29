// Lembrete de compra parada: um único e-mail para quem criou o pedido, foi ao Mercado Pago e não pagou.
// Só funciona com REMINDER_SINCE (data ISO): pedidos anteriores a ela nunca recebem. Sem a variável, fica desligado.
import {orderPayments} from './mercadopago.mjs';
const HOUR=3600000,DAY=24*HOUR;
export const REMINDER_WAIT_MS=2*HOUR,REMINDER_LIMIT_MS=2*DAY,REMINDER_DAILY_CAP=100;
const BATCH=5,MAX_ATTEMPTS=3,QUIET_MS=7*DAY;
const FROM={email:'contato@artisys.dev',name:'ArtiSys'},REPLY_TO='sistema.artisys@gmail.com',WHATSAPP='https://wa.me/5516982338805';
const SITE_PRODUCTS=['obra-na-mao','pdv-artisys-restaurantes','artisys-sistema-financeiro'];
// Pagamento em análise ainda pode ser aprovado: lembrar agora faria a pessoa pagar duas vezes.
const UNDER_REVIEW=new Set(['approved','authorized','in_process','in_mediation']);
export const REMINDER_SCHEMA=[
 "CREATE TABLE IF NOT EXISTS purchase_reminders(order_id TEXT PRIMARY KEY,customer_email TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,updated_at TEXT NOT NULL)",
 "CREATE INDEX IF NOT EXISTS idx_purchase_reminders ON purchase_reminders(customer_email,updated_at)"
];
const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=cents=>'R$ '+(cents/100).toFixed(2).replace('.',',');
// O nome é digitado por quem compra. Só entra se parecer um primeiro nome, para ninguém usar o e-mail como mural.
const firstName=value=>{const word=String(value||'').trim().split(/\s+/)[0];return /^\p{L}[\p{L}'-]{1,19}$/u.test(word)?word:'';};
/** Das 8h às 21h em Brasília (UTC-3, sem horário de verão). */
export const reminderHour=clock=>{const hour=new Date(clock-3*HOUR).getUTCHours();return hour>=8&&hour<21;};
export function reminderEmail(order,offerName,link){
 const product=String(offerName).split(' — ')[0].trim(),name=firstName(order.customer_name),hello=name?'Olá, '+name+'.':'Olá.';
 const help=WHATSAPP+'?text='+encodeURIComponent('Olá, tive uma dúvida na compra do '+product+'. Pedido '+order.id.slice(0,8)+'.');
 const intro='Você começou a compra do '+product+' e o pagamento ainda não foi concluído. Seu pedido está guardado, no valor de '+money(order.amount_cents)+', e dá para terminar por aqui, com Pix ou cartão:';
 const doubt='Se ficou alguma dúvida ou algo deu errado na hora de pagar, responda este e-mail ou chame no WhatsApp. Quem atende é quem desenvolve o sistema.';
 const last='Já pagou ou desistiu? Então não precisa fazer nada. Este é o único lembrete deste pedido.';
 return {from:FROM,to:order.customer_email,replyTo:REPLY_TO,subject:'Sua compra do '+product+' ficou guardada',
  text:[hello,intro,link,doubt+'\nWhatsApp: '+help,last,'ArtiSys\nRibeirão Preto, SP'].join('\n\n'),
  html:'<!doctype html><html lang="pt-BR"><body style="margin:0;background:#ffffff"><div style="max-width:520px;margin:0 auto;padding:28px 20px;font:16px/1.55 Arial,Helvetica,sans-serif;color:#0a1633">'+
   '<p style="margin:0 0 20px;font-size:20px;font-weight:bold">ArtiSys</p><p style="margin:0 0 14px">'+esc(hello)+'</p><p style="margin:0 0 22px">'+esc(intro)+'</p>'+
   '<p style="margin:0 0 24px"><a href="'+esc(link)+'" style="display:inline-block;background:#0257e6;color:#ffffff;text-decoration:none;font-weight:bold;padding:14px 22px;border-radius:10px">Terminar minha compra</a></p>'+
   '<p style="margin:0 0 14px">'+esc(doubt).replace('chame no WhatsApp','<a href="'+esc(help)+'" style="color:#0146ba">chame no WhatsApp</a>')+'</p>'+
   '<p style="margin:0 0 22px;font-size:14px;color:#4b5a75">'+esc(last)+'</p><p style="margin:0;font-size:14px;color:#4b5a75">ArtiSys · Ribeirão Preto, SP</p></div></body></html>'};
}
/** tools: {settle(order) confirma pagamento já feito, access(orderId) cria o código do link, audit(kind,id,details)} */
export async function sendReminders(env,db,tools,clock=Date.now()){
 const since=Date.parse(env.REMINDER_SINCE||'');
 if(!Number.isFinite(since)||typeof env.EMAIL?.send!=='function'||!env.CHECKOUT_URL||!reminderHour(clock))return 0;
 const iso=ms=>new Date(ms).toISOString(),run=(sql,...v)=>db.prepare(sql).bind(...v);
 const today=await run("SELECT COUNT(*) AS total FROM purchase_reminders WHERE status='sent' AND updated_at>?",iso(clock-DAY)).first();
 const room=Math.min(BATCH,REMINDER_DAILY_CAP-Number(today?.total||0));if(room<1)return 0;
 const due=(await run("SELECT o.*,f.name AS offer_name FROM orders o JOIN offers f ON f.id=o.offer_id WHERE o.status='pending' AND o.checkout_state='ready' AND o.payment_provider='mercadopago' AND f.active=1"+
  " AND o.product_id IN ("+SITE_PRODUCTS.map(()=>'?').join(',')+") AND o.created_at>=? AND o.created_at>? AND o.created_at<=?"+
  " AND NOT EXISTS(SELECT 1 FROM purchase_reminders r WHERE r.order_id=o.id AND (r.status!='retry' OR r.attempts>=?))"+
  " AND NOT EXISTS(SELECT 1 FROM purchase_reminders r WHERE r.customer_email=o.customer_email AND r.order_id!=o.id AND r.status IN ('sent','sending') AND r.updated_at>?)"+
  // Quem já comprou o mesmo sistema ou refez o pedido não recebe lembrete do pedido antigo.
  " AND NOT EXISTS(SELECT 1 FROM orders n WHERE n.customer_email=o.customer_email AND n.product_id=o.product_id AND n.id!=o.id AND (n.status='paid' OR (n.status='pending' AND n.created_at>o.created_at)))"+
  " ORDER BY o.created_at LIMIT ?",...SITE_PRODUCTS,iso(since),iso(clock-REMINDER_LIMIT_MS),iso(clock-REMINDER_WAIT_MS),MAX_ATTEMPTS,iso(clock-QUIET_MS),room).all()).results||[];
 let sent=0;const reached=new Set();
 for(const order of due){
  if(reached.has(order.customer_email))continue;
  let claimed=false;
  try{
   // Confere no Mercado Pago na hora: quem acabou de pagar recebe a entrega, não o lembrete.
   if((await orderPayments(env,order)).some(p=>UNDER_REVIEW.has(p.status))){await tools.settle(order);continue;}
   // Reserva antes de enviar. Se o Worker cair no meio, o pedido fica sem lembrete em vez de receber dois.
   const claim=await run("INSERT INTO purchase_reminders(order_id,customer_email,status,attempts,updated_at) VALUES(?,?,'sending',1,?) ON CONFLICT(order_id) DO UPDATE SET status='sending',attempts=attempts+1,updated_at=excluded.updated_at WHERE status='retry' AND attempts<?",order.id,order.customer_email,iso(clock),MAX_ATTEMPTS).run();
   if(!claim.meta?.changes)continue;
   claimed=true;
   const link=new URL('/pedido?id='+encodeURIComponent(order.id),env.CHECKOUT_URL).href+'#acesso='+await tools.access(order.id);
   await env.EMAIL.send(reminderEmail(order,order.offer_name,link));
   reached.add(order.customer_email);sent++;
   await run("UPDATE purchase_reminders SET status='sent',updated_at=? WHERE order_id=?",iso(clock),order.id).run();
   claimed=false;
   await tools.audit('purchase_reminder_sent',order.id,{productId:order.product_id});
  }catch(e){
   console.error('purchase reminder failed',{orderId:order.id,error:String(e?.code||e?.message).slice(0,100)});
   if(claimed&&!reached.has(order.customer_email))await run("UPDATE purchase_reminders SET status='retry',updated_at=? WHERE order_id=?",iso(clock),order.id).run();
  }
 }
 return sent;
}
