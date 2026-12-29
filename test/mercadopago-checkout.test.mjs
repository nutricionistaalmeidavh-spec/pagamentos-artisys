import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/cloudflare-worker.mjs';

const CODE='c'.repeat(64),HOUR=3600000,DAY=24*HOUR;
const orderId=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
function d1(){
 const db=new DatabaseSync(':memory:');
 const statement=(sql,args=[])=>({bind:(...v)=>statement(sql,v),async first(){return db.prepare(sql).get(...args)||null;},
  async all(){return {results:db.prepare(sql).all(...args)};},async run(){return {meta:{changes:db.prepare(sql).run(...args).changes}};}});
 return {raw:db,prepare:sql=>statement(sql),batch:list=>Promise.all(list.map(q=>q.run()))};
}
async function scenario(t){
 const links=[],licenses=[],notices=[],payments={},state={link:200,license:{released:true},notice:200};
 const env={PAGAMENTO_ARTISYS_DB:d1(),PAYMENTS_ENABLED:'true',PUBLIC_BASE_URL:'https://loja.example/',
  MERCADO_PAGO:{fetch:async req=>{const u=new URL(req.url);
   if(u.pathname==='/links'){const body=await req.json();links.push(body);return state.link===200?Response.json({id:'pref-'+links.length,url:state.url||'https://www.mercadopago.com.br/checkout/v1/redirect?pref_id=pref-'+links.length}):Response.json({error:'provider_unavailable'},{status:state.link});}
   return payments.down?Response.json({},{status:502}):Response.json({payments:payments[u.searchParams.get('reference')]||[]});}},
  VENDAS_SITE:{fetch:async req=>{const body=await req.json();
   if(new URL(req.url).pathname==='/licenses'){licenses.push(body);return Response.json(state.license);}
   notices.push(body);return Response.json({},{status:state.notice});}}};
 const original=globalThis.fetch,quiet=console.error;
 globalThis.fetch=async()=>{throw new Error('nenhuma chamada externa é esperada');};console.error=()=>{};
 t.after(()=>{globalThis.fetch=original;console.error=quiet;});
 const context=()=>{const tasks=[];return {waitUntil:x=>tasks.push(x),async flush(){while(tasks.length)await Promise.all(tasks.splice(0));}};};
 const call=async(path,{method='GET',body,code=CODE}={})=>{const ctx=context();
  const r=await worker.fetch(new Request('https://loja.example'+path,{method,headers:{authorization:'Bearer '+code,'content-type':'application/json'},body:body?JSON.stringify(body):undefined}),env,ctx);
  await ctx.flush();return {status:r.status,body:await r.json()};};
 await call('/healthz');
 const raw=env.PAGAMENTO_ARTISYS_DB.raw,at=ms=>new Date(Date.now()-ms).toISOString();
 return {env,links,licenses,notices,payments,state,call,
  add(n,{product='pdv-artisys-restaurantes',sale='one_time',cents=8990,ago=HOUR,delivery='manual'}={}){
   raw.prepare('INSERT OR IGNORE INTO offers(id,product_id,name,price_cents,sale_type,active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)').run('oferta-'+product,product,'Sistema '+product,cents,sale,at(0),at(0));
   raw.prepare("INSERT INTO orders(id,offer_id,product_id,customer_email,customer_name,amount_cents,original_amount_cents,sale_type,delivery_mode,access_hash,idem_key,created_at,updated_at) VALUES(?,?,?,?,'Ana',?,?,?,?,?,?,?,?)")
    .run(orderId(n),'oferta-'+product,product,'c'+n+'@example.com',cents,cents,sale,delivery,createHash('sha256').update(CODE).digest('hex'),'chave-'+n,at(ago),at(ago));
  },
  pay(n,x={}){(payments['artisys:pedido:'+orderId(n)]??=[]).push({id:String(100+n),status:'approved',amountCents:8990,createdAt:at(0),approvedAt:at(0),...x});},
  checkout:n=>call('/v1/orders/'+orderId(n)+'/checkout',{method:'POST',body:{provider:'mercadopago'}}),
  view:n=>call('/v1/orders/'+orderId(n)),
  age(n,ms){raw.prepare('UPDATE orders SET updated_at=? WHERE id=?').run(at(ms),orderId(n));},
  order:n=>raw.prepare('SELECT * FROM orders WHERE id=?').get(orderId(n)),
  jobs:n=>Object.fromEntries(raw.prepare('SELECT action,status FROM fulfillments WHERE order_id=?').all(orderId(n)).map(x=>[x.action,x.status])),
  retryNow(){raw.prepare('UPDATE fulfillments SET next_attempt_at=0').run();},
  async cron(){const ctx=context();await worker.scheduled({},env,ctx);await ctx.flush();}};
}

test('checkout abre no Mercado Pago com o valor do pedido e reaproveita o mesmo link',async t=>{
 const s=await scenario(t);s.add(1);
 const first=await s.checkout(1),again=await s.checkout(1);
 assert.equal(first.status,200);assert.match(first.body.checkoutUrl,/^https:\/\/www\.mercadopago\.com\.br\//);
 assert.equal(again.body.checkoutUrl,first.body.checkoutUrl);assert.equal(s.links.length,1);
 assert.equal(s.links[0].amountCents,8990);assert.equal(s.links[0].reference,'artisys:pedido:'+orderId(1));
 assert.equal(s.links[0].returnUrl,'https://loja.example/pedido?id='+orderId(1));
});
test('falha ou link estranho não prende o pedido: o comprador tenta de novo',async t=>{
 const s=await scenario(t);s.add(1);
 s.state.link=502;assert.equal((await s.checkout(1)).body.error,'mercadopago_unavailable');
 s.state.link=200;s.state.url='https://mercadopago.com.exemplo.com/x';assert.equal((await s.checkout(1)).status,502);
 s.state.url=null;assert.equal((await s.checkout(1)).status,200);
});
test('pagou: confirma na página, manda uma licença só e avisa o dono',async t=>{
 const s=await scenario(t);s.add(1);await s.checkout(1);s.age(1,HOUR);s.pay(1);
 const seen=(await s.view(1)).body.order;
 assert.equal(seen.status,'paid');assert.equal(seen.license,'sent');
 await s.cron();await s.cron();
 assert.deepEqual(s.licenses,[{orderId:orderId(1),product:'PDV',email:'c1@example.com',name:'Ana'}]);
 assert.equal(s.notices.length,1);assert.equal(s.order(1).provider_payment_id,'mp-101');
});
test('valor diferente, pagamento pendente ou provedor fora do ar nunca liberam',async t=>{
 const s=await scenario(t);for(let n=1;n<=3;n++){s.add(n);await s.checkout(n);s.age(n,HOUR);}
 s.pay(1,{amountCents:100});s.pay(2,{status:'in_process'});
 await s.cron();
 s.payments.down=true;s.age(3,HOUR);assert.equal((await s.view(3)).status,200);
 for(let n=1;n<=3;n++)assert.equal(s.order(n).status,'pending');
 assert.equal(s.licenses.length,0);
});
test('Obra na Mão libera pelo produto certo; Financeiro pede o código ao dono; Nexus só avisa',async t=>{
 const s=await scenario(t),list=[['obra-na-mao'],['artisys-sistema-financeiro'],['pdv-nexus']];
 for(const [i,[product]] of list.entries()){s.add(i+1,{product});await s.checkout(i+1);s.age(i+1,HOUR);s.pay(i+1);}
 await s.cron();
 assert.deepEqual(s.licenses.map(x=>x.product),['OBRA']);
 assert.equal((await s.view(2)).body.order.license,'manual');assert.equal((await s.view(3)).body.order.license,undefined);
 assert.ok(s.notices.some(x=>x.subject==='Envie o código: artisys-sistema-financeiro'));
});
test('licença que falha por um momento volta para a fila; a que precisa de gente avisa o dono',async t=>{
 const s=await scenario(t);s.add(1);await s.checkout(1);s.age(1,HOUR);s.pay(1);
 s.state.license={released:false,retry:true,reason:'CENTRAL_UNREACHABLE'};await s.cron();
 assert.equal(s.jobs(1).license,'failed');assert.equal((await s.view(1)).body.order.license,'sending');
 s.state.license={released:false,retry:false,reason:'LICENSE_ALREADY_ACTIVE'};s.retryNow();await s.cron();
 assert.equal(s.jobs(1).license,'awaiting_manual');
 assert.ok(s.notices.some(x=>x.subject.startsWith('Libere a licença')&&x.text.includes('já tem licença ativa')));
 assert.equal((await s.view(1)).body.order.license,'manual');
});
test('estorno bloqueia o pedido e avisa o dono; compra normal continua paga',async t=>{
 const s=await scenario(t);for(const n of [1,2]){s.add(n);await s.checkout(n);s.age(n,HOUR);s.pay(n);}
 await s.cron();s.payments['artisys:pedido:'+orderId(1)][0].status='refunded';
 await s.cron();assert.equal(s.order(1).status,'paid','confere no máximo uma vez por dia');
 s.age(1,DAY+HOUR);s.age(2,DAY+HOUR);await s.cron();
 assert.equal(s.order(1).status,'refunded');assert.equal(s.order(2).status,'paid');
 assert.equal(s.notices.filter(x=>x.subject.startsWith('Pagamento devolvido')).length,1);
});
test('mensal vira período pago, com o prazo no título do pagamento',async t=>{
 const s=await scenario(t);s.add(1,{product:'pdv-total-saas',sale:'monthly'});await s.checkout(1);
 assert.match(s.links[0].title,/1 mês$/);
});
test('a chave do Mercado Pago não existe nesta central',()=>{
 const cfg=JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
 assert.deepEqual(cfg.services.map(x=>[x.binding,x.service,x.entrypoint]),[['MERCADO_PAGO','fluxopen-security','pagamentos'],['VENDAS_SITE','artisys-mercadolivre','vendasSite']]);
 for(const f of ['cloudflare-worker','mercadopago','site-licenses'])assert.doesNotMatch(readFileSync(new URL('../src/'+f+'.mjs',import.meta.url),'utf8'),/MP_ACCESS_TOKEN|api\.mercadopago/);
});
test('PDV Nexus e PDV Total seguem fora de venda, mesmo com a oferta ativa no banco e por link antigo',async t=>{
 const s=await scenario(t),stamp=new Date().toISOString();
 for(const id of ['pdv-nexus','pdv-total-saas-mensal','pdv-total-saas-anual']){
  s.env.PAGAMENTO_ARTISYS_DB.raw.prepare("INSERT INTO offers(id,product_id,name,price_cents,active,created_at,updated_at) VALUES(?,?,'Fora de venda',3990,1,?,?) ON CONFLICT(id) DO UPDATE SET active=1").run(id,id,stamp,stamp);
  assert.ok(!(await s.call('/v1/catalog')).body.offers.some(x=>x.id===id));
  const r=await s.call('/v1/orders',{method:'POST',body:{offerId:id,email:'a@example.com',idempotencyKey:'x'.repeat(20)}});
  assert.equal(r.status,404);assert.equal(r.body.error,'offer_not_available');
 }
});
test('quem volta por outro navegador abre o pedido confirmando o e-mail, e o código antigo continua valendo',async t=>{
 const s=await scenario(t);s.add(1);
 const recover=email=>s.call('/v1/orders/'+orderId(1)+'/recover',{method:'POST',body:{email},code:''});
 assert.equal((await recover('outra@example.com')).status,404);
 const ok=await recover(' C1@example.com ');assert.equal(ok.status,200);assert.match(ok.body.orderAccessToken,/^[a-f0-9]{64}$/);
 assert.equal((await s.call('/v1/orders/'+orderId(1),{code:ok.body.orderAccessToken})).status,200);
 assert.equal((await s.view(1)).status,200);
 s.add(2);assert.equal((await s.call('/v1/orders/'+orderId(2),{code:ok.body.orderAccessToken})).status,404);
 assert.equal((await s.call('/v1/orders/'+orderId(1),{code:''})).status,404);
 for(let i=0;i<6;i++)await recover('outra@example.com');
 assert.equal((await recover('c1@example.com')).status,429);
 assert.equal((await s.call('/v1/orders/'+orderId(9)+'/recover',{method:'POST',body:{email:'c1@example.com'}})).status,404);
});
test('cupom mostra o mesmo valor que o pedido vai cobrar',async t=>{
 const s=await scenario(t);s.add(1);
 s.env.PAGAMENTO_ARTISYS_DB.raw.prepare("INSERT INTO coupons VALUES('VOLTA15',15,1,'x'),('VELHO',50,0,'x')").run();
 const offerId='oferta-pdv-artisys-restaurantes',check=code=>s.call('/v1/coupons/check',{method:'POST',body:{offerId,code}});
 const ok=await check('volta15');assert.equal(ok.status,200);assert.equal(ok.body.percentOff,15);
 const order=await s.call('/v1/orders',{method:'POST',body:{offerId,email:'ana@example.com',couponCode:'volta15',idempotencyKey:'x'.repeat(20)}});
 assert.equal(order.status,201);assert.equal(order.body.order.amountCents,ok.body.priceCents);
 for(const code of ['VELHO','NADA',''])assert.equal((await check(code)).body.error,'invalid_coupon');
});
test('endereço comercial: link antigo redireciona e a volta do pagamento fica no mesmo endereço do pedido',async t=>{
 const s=await scenario(t);s.add(1);s.add(2);
 s.env.PAGAMENTO_ARTISYS_ASSETS={fetch:async r=>new Response(new URL(r.url).pathname)};
 const get=url=>worker.fetch(new Request(url,{redirect:'manual'}),s.env,{});
 assert.equal((await get('https://loja.example/comprar?oferta=obra-na-mao')).status,200);
 s.env.CHECKOUT_URL='https://pagar.artisys.dev';
 const moved=await get('https://loja.example/comprar?oferta=obra-na-mao');
 assert.equal(moved.status,302);assert.equal(moved.headers.get('location'),'https://pagar.artisys.dev/comprar?oferta=obra-na-mao');
 assert.equal((await get('https://pagar.artisys.dev/comprar')).status,200);
 assert.equal((await get('https://loja.example/pedido?id=x')).status,200);
 assert.equal(await (await get('https://pagar.artisys.dev/assets/checkout/obra-na-mao.webp')).text(),'/checkout/obra-na-mao.webp');
 assert.equal((await get('https://pagar.artisys.dev/assets/checkout/../admin.html')).status,404);
 await s.checkout(1);assert.equal(s.links[0].returnUrl,'https://loja.example/pedido?id='+orderId(1));
 await worker.fetch(new Request('https://pagar.artisys.dev/v1/orders/'+orderId(2)+'/checkout',{method:'POST',headers:{authorization:'Bearer '+CODE,origin:'https://pagar.artisys.dev'},body:'{"provider":"mercadopago"}'}),s.env,{});
 assert.equal(s.links[1].returnUrl,'https://pagar.artisys.dev/pedido?id='+orderId(2));
});
