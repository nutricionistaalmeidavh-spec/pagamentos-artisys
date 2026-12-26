// Porta interna do Blindora: só existe por service binding da Cloudflare, sem rota pública.
// A chave do Asaas continua apenas nesta central. O Blindora só cria, consulta e cancela
// assinaturas cuja referência começa com "blindora:"; o resto da conta fica fora do alcance.
import {gatewayConfig} from './asaas.mjs';

const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}});
const refuse=(status,description)=>json({errors:[{description}]},status);
const UUID='[A-Za-z0-9-]{8,64}';
const CUSTOMER_REF=new RegExp('^blindora:'+UUID+'$');
const SUBSCRIPTION_REF=new RegExp('^blindora:'+UUID+':[a-z]{2,20}$');
const PROVIDER_ID=/^[A-Za-z0-9_-]{3,100}$/;
const MAX_VALUE=1000;

async function asaas(env,fetchImpl,path,init={}){
 const response=await fetchImpl(gatewayConfig(env)+path,{...init,headers:{
  accept:'application/json','content-type':'application/json',access_token:env.ASAAS_API_KEY,'User-Agent':'PagamentoArtiSys/0.2.0 (CloudflareWorkers)'
 },signal:AbortSignal.timeout(15000)});
 return {status:response.status,ok:response.ok,body:await response.json().catch(()=>({}))};
}
const relay=(result,pick)=>{
 if(result.ok)return json(pick(result.body));
 // 401/403 do provedor é problema de configuração da central, não do cliente.
 if(result.status===401||result.status===403)return refuse(502,'A central de pagamentos não conseguiu autenticar no Asaas');
 return refuse(result.status>=500?502:result.status,String(result.body?.errors?.[0]?.description||'HTTP '+result.status).slice(0,200));
};
const payment=p=>({id:p.id,status:p.status,value:p.value,dueDate:p.dueDate,subscription:p.subscription,externalReference:p.externalReference,invoiceUrl:p.invoiceUrl});

export async function handleBlindora(request,env,fetchImpl=fetch){
 if(env.PAYMENTS_ENABLED!=='true'||!env.ASAAS_API_KEY)return refuse(503,'Pagamentos desativados na central');
 const path=new URL(request.url).pathname,method=request.method;
 let input={};
 if(method==='POST'){
  const raw=await request.text();
  if(raw.length>8192)return refuse(413,'Pedido grande demais');
  try{input=JSON.parse(raw)}catch{return refuse(400,'JSON inválido')}
  if(!input||typeof input!=='object')return refuse(400,'JSON inválido');
 }
 if(method==='GET'&&path==='/status')
  return relay(await asaas(env,fetchImpl,'/customers?limit=1'),()=>({ok:true,sandbox:gatewayConfig(env).includes('sandbox')}));
 if(method==='POST'&&path==='/customers'){
  if(!CUSTOMER_REF.test(String(input.externalReference||'')))return refuse(403,'Referência fora do Blindora');
  const body={name:String(input.name||'').slice(0,120),email:String(input.email||'').slice(0,254),cpfCnpj:String(input.cpfCnpj||'').replace(/\D/g,''),externalReference:input.externalReference};
  return relay(await asaas(env,fetchImpl,'/customers',{method,body:JSON.stringify(body)}),r=>({id:r.id}));
 }
 if(method==='POST'&&path==='/subscriptions'){
  if(!SUBSCRIPTION_REF.test(String(input.externalReference||'')))return refuse(403,'Referência fora do Blindora');
  if(!PROVIDER_ID.test(String(input.customer||'')))return refuse(422,'Cliente inválido');
  const value=Number(input.value);
  if(!Number.isFinite(value)||value<5||value>MAX_VALUE)return refuse(422,'Valor fora do limite do Blindora');
  if(!/^\d{4}-\d{2}-\d{2}$/.test(String(input.nextDueDate||'')))return refuse(422,'Vencimento inválido');
  const body={customer:input.customer,billingType:'UNDEFINED',value,nextDueDate:input.nextDueDate,cycle:'MONTHLY',description:String(input.description||'Blindora').slice(0,200),externalReference:input.externalReference};
  return relay(await asaas(env,fetchImpl,'/subscriptions',{method,body:JSON.stringify(body)}),r=>({id:r.id}));
 }
 const match=path.match(/^\/subscriptions\/([A-Za-z0-9_-]{3,100})(\/payments)?$/);
 if(match&&((method==='GET'&&match[2])||(method==='DELETE'&&!match[2]))){
  const owner=await asaas(env,fetchImpl,'/subscriptions/'+match[1]);
  // Cancelar o que já não existe é sucesso; consultar devolve lista vazia.
  if(owner.status===404||(owner.ok&&owner.body.deleted===true&&method==='DELETE'))return json(method==='DELETE'?{deleted:true}:{data:[]});
  if(!owner.ok)return relay(owner,()=>({}));
  if(!SUBSCRIPTION_REF.test(String(owner.body.externalReference||'')))return refuse(403,'Assinatura fora do Blindora');
  if(method==='DELETE')return relay(await asaas(env,fetchImpl,'/subscriptions/'+match[1],{method}),()=>({deleted:true}));
  return relay(await asaas(env,fetchImpl,'/subscriptions/'+match[1]+'/payments?limit=100'),r=>({data:(Array.isArray(r.data)?r.data:[]).map(payment)}));
 }
 return refuse(404,'Operação não permitida');
}
