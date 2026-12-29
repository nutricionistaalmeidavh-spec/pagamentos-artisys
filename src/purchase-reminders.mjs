// Lembrete de compra parada: um único e-mail para quem criou o pedido, foi ao Mercado Pago e não pagou.
// Só funciona com REMINDER_SINCE (data ISO): pedidos anteriores a ela nunca recebem. Sem a variável, fica desligado.
import {orderPayments} from './mercadopago.mjs';
const HOUR=3600000,DAY=24*HOUR;
export const REMINDER_WAIT_MS=2*HOUR,REMINDER_LIMIT_MS=2*DAY,REMINDER_DAILY_CAP=100;
const BATCH=5,MAX_ATTEMPTS=3,QUIET_MS=7*DAY;
const FROM={email:'contato@artisys.dev',name:'ArtiSys'},REPLY_TO='sistema.artisys@gmail.com',WHATSAPP='https://wa.me/5516982338805';
// Só estes sistemas recebem lembrete. A foto é JPG porque o Outlook não abre WebP.
const SITE_PRODUCTS={
 'obra-na-mao':{name:'Obra na Mão',image:'email-obra-na-mao',alt:'Painel do Obra na Mão com contas, caixa e resultado do mês',terms:'Licença de 1 ano, sem mensalidade'},
 'pdv-artisys-restaurantes':{name:'PDV ArtiSys',image:'email-pdv-artisys',alt:'PDV ArtiSys em um notebook com balança, gaveta e leitor',terms:'Pagamento único, sem mensalidade'},
 'artisys-sistema-financeiro':{name:'ArtiSys Financeiro',image:'email-financeiro',alt:'Painel do ArtiSys Financeiro com saldo e contas',terms:'Pagamento único, sem mensalidade'}
};
const PRODUCT_IDS=Object.keys(SITE_PRODUCTS);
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
const FONT="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
const table=(style,rows)=>'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;'+style+'">'+rows+'</table>';
const button=(href,label,fill)=>table('','<tr><td align="center" bgcolor="'+(fill?'#0257e6':'#ffffff')+'" style="border-radius:10px;border:1px solid '+(fill?'#0257e6':'#0a1633')+'"><a href="'+esc(href)+'" style="display:block;padding:15px 20px;'+FONT+'font-size:16px;line-height:20px;font-weight:bold;color:'+(fill?'#ffffff':'#0a1633')+';text-decoration:none">'+esc(label)+'</a></td></tr>');
export function reminderEmail(order,link){
 const item=SITE_PRODUCTS[order.product_id],product=item.name,name=firstName(order.customer_name),hello=name?'Olá, '+name+'.':'Olá.';
 const assets=new URL('/assets/checkout/',link).href,number=order.id.slice(0,8),price=money(order.amount_cents);
 const help=WHATSAPP+'?text='+encodeURIComponent('Olá, tive uma dúvida na compra do '+product+'. Pedido '+number+'.');
 const intro='Você começou a compra do '+product+' e o pagamento ainda não foi concluído. Seu pedido está guardado e dá para terminar de onde parou.';
 const doubt='Ficou com dúvida ou algo deu errado na hora de pagar? Responda este e-mail ou chame no WhatsApp. Quem atende é quem desenvolve o sistema.';
 const last='Já pagou ou desistiu? Então não precisa fazer nada. Este é o único lembrete deste pedido.';
 const after=['Pix ou cartão, pelo Mercado Pago','Código da licença enviado para este e-mail','7 dias para desistir da compra'];
 const line=(label,value,strong)=>'<tr><td style="padding:9px 0;border-top:1px solid #d5deec;'+FONT+'font-size:14px;line-height:20px;color:#4b5a75">'+label+'</td><td align="right" style="padding:9px 0 9px 12px;border-top:1px solid #d5deec;'+FONT+(strong?'font-size:20px;line-height:24px;font-weight:bold;':'font-size:14px;line-height:20px;')+'color:#0a1633">'+esc(value)+'</td></tr>';
 const p=(text,style)=>'<p style="margin:0;'+FONT+'font-size:16px;line-height:24px;color:#0a1633;'+(style||'')+'">'+text+'</p>';
 const html='<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>'+esc('Sua compra do '+product+' ficou guardada')+'</title>'+
  '<style>@media(max-width:480px){.pad{padding-left:20px!important;padding-right:20px!important}.outer{padding:0!important}.card{border-radius:0!important;border:0!important}}</style></head><body style="margin:0;padding:0;background:#edf3fc">'+
  '<div style="display:none;max-height:0;overflow:hidden;opacity:0">'+esc('Termine com Pix ou cartão. '+price+', '+item.terms.toLowerCase()+'.')+'</div>'+
  table('background:#edf3fc','<tr><td align="center" class="outer" style="padding:28px 12px">'+
  '<table role="presentation" class="card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;border-collapse:separate;background:#ffffff;border:1px solid #d5deec;border-radius:16px;overflow:hidden">'+
  '<tr><td class="pad" style="padding:20px 32px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td><img src="'+assets+'email-logo.png" width="36" height="36" alt="" style="display:block;border:0;border-radius:9px"></td><td style="padding-left:10px;'+FONT+'font-size:20px;line-height:24px;font-weight:bold;color:#0a1633">ArtiSys</td></tr></table></td></tr>'+
  '<tr><td style="background:#dce8ff"><img src="'+assets+item.image+'.jpg" width="560" alt="'+esc(item.alt)+'" style="display:block;width:100%;height:auto;border:0;'+FONT+'font-size:14px;color:#0a1633"></td></tr>'+
  '<tr><td class="pad" style="padding:28px 32px 0"><h1 style="margin:0 0 14px;'+FONT+'font-size:24px;line-height:30px;font-weight:bold;color:#0a1633">Sua compra ficou guardada</h1>'+p(esc(hello),'margin-bottom:8px')+p(esc(intro))+'</td></tr>'+
  '<tr><td class="pad" style="padding:22px 32px 0">'+table('background:#f5f8fe;border-radius:12px','<tr><td style="padding:16px 18px 8px">'+p('<strong>'+esc(product)+'</strong>')+p(esc(item.terms),'font-size:14px;line-height:20px;color:#4b5a75;margin-bottom:12px')+table('',line('Pedido',number)+line('Total',price,true))+'</td></tr>')+'</td></tr>'+
  '<tr><td class="pad" style="padding:22px 32px 0">'+button(link,'Terminar minha compra',true)+'</td></tr>'+
  '<tr><td class="pad" style="padding:18px 32px 0">'+table('',after.map(x=>'<tr><td width="24" valign="top" style="padding:3px 0;'+FONT+'font-size:14px;line-height:20px;font-weight:bold;color:#0257e6">&#10003;</td><td style="padding:3px 0;'+FONT+'font-size:14px;line-height:20px;color:#4b5a75">'+esc(x)+'</td></tr>').join(''))+'</td></tr>'+
  '<tr><td class="pad" style="padding:26px 32px 30px">'+table('border-top:1px solid #d5deec','<tr><td style="padding-top:22px">'+p(esc(doubt),'font-size:15px;line-height:23px;margin-bottom:16px')+button(help,'Chamar no WhatsApp',false)+'</td></tr>')+'</td></tr></table>'+
  '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px"><tr><td class="pad" align="center" style="padding:20px 32px">'+p(esc(last),'font-size:13px;line-height:20px;color:#4b5a75;margin-bottom:6px')+p('ArtiSys · Ribeirão Preto, SP','font-size:13px;line-height:20px;color:#4b5a75')+'</td></tr></table></td></tr>')+'</body></html>';
 return {from:FROM,to:order.customer_email,replyTo:REPLY_TO,subject:'Sua compra do '+product+' ficou guardada',html,
  text:[hello,intro,'Pedido '+number+'\nTotal: '+price+' ('+item.terms.toLowerCase()+')','Terminar minha compra:\n'+link,after.map(x=>'- '+x).join('\n'),doubt+'\nWhatsApp: '+help,last,'ArtiSys\nRibeirão Preto, SP'].join('\n\n')};
}
/** tools: {settle(order) confirma pagamento já feito, access(orderId) cria o código do link, audit(kind,id,details)} */
export async function sendReminders(env,db,tools,clock=Date.now()){
 const since=Date.parse(env.REMINDER_SINCE||'');
 if(!Number.isFinite(since)||typeof env.EMAIL?.send!=='function'||!env.CHECKOUT_URL||!reminderHour(clock))return 0;
 const iso=ms=>new Date(ms).toISOString(),run=(sql,...v)=>db.prepare(sql).bind(...v);
 const today=await run("SELECT COUNT(*) AS total FROM purchase_reminders WHERE status='sent' AND updated_at>?",iso(clock-DAY)).first();
 const room=Math.min(BATCH,REMINDER_DAILY_CAP-Number(today?.total||0));if(room<1)return 0;
 const due=(await run("SELECT o.* FROM orders o JOIN offers f ON f.id=o.offer_id WHERE o.status='pending' AND o.checkout_state='ready' AND o.payment_provider='mercadopago' AND f.active=1"+
  " AND o.product_id IN ("+PRODUCT_IDS.map(()=>'?').join(',')+") AND o.created_at>=? AND o.created_at>? AND o.created_at<=?"+
  " AND NOT EXISTS(SELECT 1 FROM purchase_reminders r WHERE r.order_id=o.id AND (r.status!='retry' OR r.attempts>=?))"+
  " AND NOT EXISTS(SELECT 1 FROM purchase_reminders r WHERE r.customer_email=o.customer_email AND r.order_id!=o.id AND r.status IN ('sent','sending') AND r.updated_at>?)"+
  // Quem já comprou o mesmo sistema ou refez o pedido não recebe lembrete do pedido antigo.
  " AND NOT EXISTS(SELECT 1 FROM orders n WHERE n.customer_email=o.customer_email AND n.product_id=o.product_id AND n.id!=o.id AND (n.status='paid' OR (n.status='pending' AND n.created_at>o.created_at)))"+
  " ORDER BY o.created_at LIMIT ?",...PRODUCT_IDS,iso(since),iso(clock-REMINDER_LIMIT_MS),iso(clock-REMINDER_WAIT_MS),MAX_ATTEMPTS,iso(clock-QUIET_MS),room).all()).results||[];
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
   await env.EMAIL.send(reminderEmail(order,link));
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
