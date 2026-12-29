import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/cloudflare-worker.mjs';

const CODE='c'.repeat(64),HOUR=3600000;
function d1(){
 const db=new DatabaseSync(':memory:');
 const statement=(sql,args=[])=>({
  bind(...values){return statement(sql,values);},
  async first(){return db.prepare(sql).get(...args)||null;},
  async all(){return {results:db.prepare(sql).all(...args)};},
  async run(){return {meta:{changes:db.prepare(sql).run(...args).changes}};}
 });
 return {raw:db,prepare:sql=>statement(sql),batch:list=>Promise.all(list.map(q=>q.run()))};
}
function context(){
 const tasks=[];
 return {waitUntil(t){tasks.push(t);},async flush(){while(tasks.length)await Promise.all(tasks.splice(0));}};
}
const orderId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
// Pagamentos existem só no "Asaas" simulado; nenhum webhook é enviado em nenhum teste.
async function scenario(t,payments={}){
 const env={PAGAMENTO_ARTISYS_DB:d1(),PAYMENTS_ENABLED:'true',ASAAS_API_KEY:'chave-de-teste',ASAAS_API_BASE_URL:'https://api.asaas.com/v3'};
 const asked=[],original=globalThis.fetch,quiet=console.error;
 globalThis.fetch=async url=>{
  const session=new URL(url).searchParams.get('checkoutSession');asked.push(session);
  const found=payments[session];
  if(typeof found==='number')return new Response('{}',{status:found});
  return new Response(JSON.stringify({data:found?[found]:[],hasMore:false}),{status:200});
 };
 console.error=()=>{};
 t.after(()=>{globalThis.fetch=original;console.error=quiet;});
 await worker.fetch(new Request('https://loja.example/healthz'),env,context());
 const raw=env.PAGAMENTO_ARTISYS_DB.raw;
 return {asked,
  add(n,ageMs){
   const at=new Date(Date.now()-ageMs).toISOString();
   raw.prepare("INSERT INTO orders(id,offer_id,product_id,customer_email,amount_cents,original_amount_cents,sale_type,delivery_mode,payment_provider,checkout_id,checkout_url,checkout_state,access_hash,idem_key,created_at,updated_at) VALUES(?,'kit','kit',?,3990,3990,'one_time','manual','asaas',?,'https://asaas.com/x','ready',?,?,?,?)")
    .run(orderId(n),'c'+n+'@example.com','checkout-'+n,createHash('sha256').update(CODE).digest('hex'),'chave-'+n,at,at);
  },
  order:n=>raw.prepare('SELECT * FROM orders WHERE id=?').get(orderId(n)),
  deliveries:n=>raw.prepare('SELECT count(*) n FROM fulfillments WHERE order_id=?').get(orderId(n)).n,
  async cron(){const ctx=context();await worker.scheduled({},env,ctx);await ctx.flush();},
  async view(n,code=CODE){
   const ctx=context(),r=await worker.fetch(new Request('https://loja.example/v1/orders/'+orderId(n),{headers:{authorization:'Bearer '+code}}),env,ctx);
   await ctx.flush();return {status:r.status,body:await r.json()};
  }};
}
const paid=(n,extra={})=>({id:'pay_'+n,status:'RECEIVED',value:39.9,checkoutSession:'checkout-'+n,externalReference:orderId(n),...extra});

test('sem webhook: a rotina agendada confirma o pagamento e libera uma única entrega',async t=>{
 const s=await scenario(t,{'checkout-1':paid(1)});s.add(1,HOUR);
 await s.cron();await s.cron();
 assert.equal(s.order(1).status,'paid');
 assert.equal(s.order(1).provider_payment_id,'pay_1');
 assert.equal(s.deliveries(1),1);
});
test('checkouts abandonados não travam a fila: quem pagou é confirmado',async t=>{
 const s=await scenario(t,{'checkout-40':paid(40)});
 for(let n=1;n<=30;n++)s.add(n,10*HOUR-n*1000);
 s.add(40,HOUR);
 for(let i=0;i<3;i++)await s.cron();
 assert.equal(s.order(40).status,'paid');
 assert.equal(s.order(1).status,'pending');
});
test('pedido sem pagamento é encerrado só depois de três dias e só com resposta do Asaas',async t=>{
 const s=await scenario(t,{'checkout-3':401,'checkout-4':paid(4)});
 s.add(1,71*HOUR);s.add(2,73*HOUR);s.add(3,73*HOUR);s.add(4,73*HOUR);
 await s.cron();
 assert.equal(s.order(1).status,'pending');
 assert.equal(s.order(2).status,'expired');
 assert.equal(s.order(3).status,'pending');
 assert.equal(s.order(4).status,'paid');
});
test('abrir a página do pedido confirma na hora, com código válido e sem repetir a consulta',async t=>{
 const s=await scenario(t,{'checkout-1':paid(1)});s.add(1,HOUR);s.add(2,HOUR);
 assert.equal((await s.view(1,'d'.repeat(64))).status,404);
 assert.equal(s.asked.length,0);
 const seen=await s.view(1);
 assert.equal(seen.body.order.status,'paid');
 assert.equal(s.deliveries(1),1);
 for(let i=0;i<4;i++)assert.equal((await s.view(2)).body.order.status,'pending');
 assert.equal(s.asked.filter(x=>x==='checkout-2').length,1);
});
test('valor diferente, pagamento de outro pedido ou Asaas fora do ar nunca confirmam',async t=>{
 const s=await scenario(t,{'checkout-1':paid(1,{value:1}),'checkout-2':paid(2,{externalReference:orderId(9)}),'checkout-3':500,'checkout-4':paid(4,{status:'PENDING'})});
 for(let n=1;n<=4;n++)s.add(n,HOUR);
 for(let n=1;n<=4;n++){const r=await s.view(n);assert.equal(r.status,200);assert.equal(r.body.order.status,'pending');}
 await s.cron();
 for(let n=1;n<=4;n++){assert.equal(s.order(n).status,'pending');assert.equal(s.deliveries(n),0);}
});
