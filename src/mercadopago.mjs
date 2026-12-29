// Mercado Pago pela porta interna do Worker da Blindora (service binding MERCADO_PAGO).
// A chave do Mercado Pago não existe nesta central: aqui só se cria link e se consulta o pedido.
const PAYMENT_HOST=/(^|\.)mercadopago\.com(\.br)?$/;
const REVERSED=new Set(['refunded','charged_back']);
export const mercadoPagoReady=env=>typeof env.MERCADO_PAGO?.fetch==='function'&&!!env.PUBLIC_BASE_URL;
export const orderReference=id=>'artisys:pedido:'+id;
export function validPaymentUrl(value){
 try{const u=new URL(value);return u.protocol==='https:'&&PAYMENT_HOST.test(u.hostname)&&!u.username&&!u.password;}catch{return false;}
}
async function ask(env,path,body){
 const response=await env.MERCADO_PAGO.fetch(new Request('https://pagamentos.internal'+path,{method:body?'POST':'GET',
  ...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})}));
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error('mercadopago_'+String(data.error||'http_'+response.status).slice(0,60));
 return data;
}
const PERIOD={monthly:' · 1 mês',yearly:' · 12 meses'};
// Cada link paga uma vez. Oferta mensal ou anual vira período pago, sem cobrança automática depois.
export async function createPaymentLink(env,order,offer,base=env.PUBLIC_BASE_URL){
 const data=await ask(env,'/links',{reference:orderReference(order.id),title:offer.name+(PERIOD[order.sale_type]||''),amountCents:order.amount_cents,
  email:order.customer_email,returnUrl:new URL('/pedido?id='+encodeURIComponent(order.id),base).href,installments:12});
 if(!/^[A-Za-z0-9_-]{3,120}$/.test(String(data.id||''))||!validPaymentUrl(data.url))throw new Error('mercadopago_link_invalid');
 return {id:String(data.id),link:data.url};
}
const byDate=(a,b)=>String(a.approvedAt||a.createdAt||'').localeCompare(String(b.approvedAt||b.createdAt||''));
export async function orderPayments(env,order){
 const data=await ask(env,'/payments?reference='+encodeURIComponent(orderReference(order.id)));
 if(!Array.isArray(data.payments))throw new Error('mercadopago_payments_invalid');
 return data.payments.filter(p=>p?.id).sort(byDate);
}
/** Primeiro pagamento aprovado com o valor do pedido, ou null. */
export async function verifyLinkPayment(env,order){
 const approved=(await orderPayments(env,order)).filter(p=>p.status==='approved');
 if(!approved.length)return null;
 const match=approved.filter(p=>p.amountCents===order.amount_cents);
 if(!match.length)throw new Error('payment_amount_mismatch');
 return {paymentId:'mp-'+match[0].id,subscriptionId:null,status:'APPROVED',duplicates:match.length-1};
}
export async function paymentReversed(env,order){
 const own=(await orderPayments(env,order)).find(p=>'mp-'+p.id===order.provider_payment_id);
 return !!own&&REVERSED.has(own.status);
}
