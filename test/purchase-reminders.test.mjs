import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {reminderEmail,reminderHour} from '../src/purchase-reminders.mjs';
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


const NOON=Date.parse('2027-01-05T15:00:00.000Z');
async function shop(t,now=NOON){
 t.mock.timers.enable({apis:['Date'],now});
 const s=await scenario(t),mail=[];
 Object.assign(s.env,{CHECKOUT_URL:'https://pagar.artisys.dev',REMINDER_SINCE:'2027-01-01T00:00:00.000Z',EMAIL:{send:async m=>{if(s.mailDown)throw new Error('fora');mail.push(m);}}});
 return Object.assign(s,{mail,async stalled(n,opts={}){s.add(n,{ago:3*HOUR,...opts});assert.equal((await s.checkout(n)).status,200);}});
}
test('compra parada recebe um único e-mail, e o link abre o pedido',async t=>{
 const s=await shop(t);await s.stalled(1);await s.cron();
 assert.equal(s.mail.length,1);const m=s.mail[0];
 assert.equal(m.to,'c1@example.com');assert.equal(m.from.email,'contato@artisys.dev');assert.match(m.text,/^Olá, Ana\./);assert.match(m.text,/R\$ 89,90/);
 const link=new URL(m.text.match(/https:\/\/pagar\S+/)[0]);
 assert.equal(link.origin+link.pathname+link.search,'https://pagar.artisys.dev/pedido?id='+orderId(1));
 const code=link.hash.slice('#acesso='.length);assert.match(code,/^[a-f0-9]{64}$/);
 assert.equal((await s.call('/v1/orders/'+orderId(1),{code})).status,200);
 await s.cron();t.mock.timers.tick(DAY);await s.cron();assert.equal(s.mail.length,1);
});
test('não lembra quem pagou, está em análise, acabou de comprar, é antigo ou refez o pedido',async t=>{
 const s=await shop(t);
 await s.stalled(1);s.pay(1);
 await s.stalled(2);s.pay(2,{status:'in_process',approvedAt:null});
 await s.stalled(3,{ago:HOUR});
 await s.stalled(4,{ago:50*HOUR});
 await s.stalled(5,{ago:5*DAY});
 await s.stalled(6);await s.stalled(7,{ago:HOUR});s.env.PAGAMENTO_ARTISYS_DB.raw.prepare("UPDATE orders SET customer_email='c6@example.com' WHERE id=?").run(orderId(7));
 s.add(8,{ago:3*HOUR});
 t.mock.timers.tick(30000);await s.cron();
 assert.deepEqual(s.mail,[]);assert.equal(s.order(1).status,'paid');assert.equal(s.order(2).status,'pending');
});
test('Pix gerado e não pago é compra parada; o mesmo e-mail só recebe um lembrete por semana',async t=>{
 const s=await shop(t);await s.stalled(1);s.pay(1,{status:'pending',approvedAt:null});
 await s.stalled(2,{product:'obra-na-mao',cents:29990});s.env.PAGAMENTO_ARTISYS_DB.raw.prepare("UPDATE orders SET customer_email='c1@example.com'").run();
 await s.cron();await s.cron();assert.equal(s.mail.length,1);
});
test('falha no envio tenta até 3 vezes; Mercado Pago fora do ar não envia às cegas',async t=>{
 const s=await shop(t);await s.stalled(1);s.payments.down=true;await s.cron();assert.equal(s.mail.length,0);
 s.payments.down=false;s.mailDown=true;for(let i=0;i<4;i++)await s.cron();
 s.mailDown=false;await s.cron();assert.equal(s.mail.length,0);
 await s.stalled(2);s.mailDown=true;await s.cron();s.mailDown=false;await s.cron();assert.equal(s.mail.length,1);
});
test('fica desligado sem a data de início e em silêncio de madrugada',async t=>{
 const s=await shop(t);await s.stalled(1);delete s.env.REMINDER_SINCE;await s.cron();assert.equal(s.mail.length,0);
 assert.equal(reminderHour(Date.parse('2027-01-05T10:59:00Z')),false);assert.equal(reminderHour(Date.parse('2027-01-05T11:00:00Z')),true);
 assert.equal(reminderHour(Date.parse('2027-01-05T23:59:00Z')),true);assert.equal(reminderHour(Date.parse('2027-01-06T00:00:00Z')),false);
});
test('nome estranho não entra no e-mail e o HTML é escapado',()=>{
 const base={id:orderId(1),customer_email:'a@example.com',amount_cents:29990,product_id:'obra-na-mao'};
 for(const name of ['http://golpe.example','<b>x</b>','PROMO123',''])assert.match(reminderEmail({...base,customer_name:name},'https://x.example/').text,/^Olá\.\n/);
 const m=reminderEmail({...base,customer_name:'João Silva'},'https://x.example/?a=1&b=2');
 assert.match(m.text,/^Olá, João\./);assert.match(m.html,/https:\/\/x\.example\/assets\/checkout\/email-obra-na-mao\.jpg/);assert.ok(m.html.length<100000);
 for(const id of ['obra-na-mao','pdv-artisys-restaurantes','artisys-sistema-financeiro'])for(const [,file] of reminderEmail({...base,product_id:id},'https://x.example/').html.matchAll(/checkout\/([a-z0-9-]+\.(?:jpg|png))/g))assert.ok(readFileSync(new URL('../public/checkout/'+file,import.meta.url)).length>500);
 assert.match(m.html,/a=1&amp;b=2/);
});
