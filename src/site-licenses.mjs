// Depois do pagamento: licença automática e aviso ao dono, pela porta interna do Agente Mercado Livre
// (service binding VENDAS_SITE), que já libera as mesmas licenças para as vendas de lá.
const LICENSES={'pdv-artisys-restaurantes':'PDV','obra-na-mao':'OBRA'};
// O Financeiro só ativa com código assinado no computador do dono.
const MANUAL_CODE=new Set(['artisys-sistema-financeiro']);
export const licenseFor=productId=>Object.hasOwn(LICENSES,productId)?LICENSES[productId]:null;
export const licenseMode=productId=>licenseFor(productId)?'automatic':MANUAL_CODE.has(productId)?'manual':'none';
const MAX_ATTEMPTS=8;
const REASONS={
 LICENSE_ALREADY_ACTIVE:'o comprador já tem licença ativa deste sistema',
 EMAIL_NOT_SENT:'a licença foi criada, mas o e-mail não saiu',
 OBRA_NOT_CONFIRMED:'o Obra na Mão não confirmou se a licença foi criada'
};
async function ask(env,path,body){
 if(typeof env.VENDAS_SITE?.fetch!=='function')throw new Error('site_sales_not_configured');
 const response=await env.VENDAS_SITE.fetch(new Request('https://vendas.internal'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));
 const data=await response.json().catch(()=>({}));
 if(!response.ok)throw new Error('site_sales_'+String(data.error||'http_'+response.status).slice(0,60));
 return data;
}
const money=cents=>'R$ '+(cents/100).toFixed(2).replace('.',',');
const facts=order=>['Sistema: '+order.product_id,'Valor: '+money(order.amount_cents),'Comprador: '+(order.customer_name||'sem nome'),'E-mail: '+order.customer_email,'Pedido: '+order.id].join('\n');
export const warnOwner=(env,order,subject,text)=>ask(env,'/notices',{subject,text:text+'\n\n'+facts(order)});
export function announceSale(env,order){
 const mode=licenseMode(order.product_id);
 return warnOwner(env,order,(mode==='manual'?'Envie o código: ':'Venda no site: ')+order.product_id,
  mode==='manual'?'Pagamento confirmado. O instalador já foi liberado, mas este sistema precisa de um código seu: gere e envie para o e-mail do comprador.'
  :mode==='automatic'?'Pagamento confirmado. A licença vai sozinha para o e-mail do comprador; se algo falhar, você recebe outro aviso.'
  :'Pagamento confirmado. O acesso é liberado sozinho; você não precisa enviar nada.');
}
/** Devolve o estado final da entrega da licença. Falha passageira lança erro e volta para a fila. */
export async function releaseSiteLicense(env,order,attempts){
 const result=await ask(env,'/licenses',{orderId:order.id,product:licenseFor(order.product_id),email:order.customer_email,name:order.customer_name});
 if(result.released)return {status:'delivered',reason:null};
 const reason=String(result.reason||'UNKNOWN').slice(0,80);
 if(result.retry&&attempts+1<MAX_ATTEMPTS)throw new Error('license_retry_'+reason);
 await warnOwner(env,order,'Libere a licença: '+order.product_id,'O pagamento foi confirmado, mas a licença não saiu sozinha: '+(REASONS[reason]||reason)+'. Confira na Central de Licenças e responda ao comprador.');
 return {status:'awaiting_manual',reason};
}
