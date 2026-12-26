import test from 'node:test';
import assert from 'node:assert/strict';
import {handleBlindora} from '../src/blindora-gateway.mjs';
import worker,{blindora} from '../src/cloudflare-worker.mjs';
const env={PAYMENTS_ENABLED:'true',ASAAS_API_KEY:'chave-de-teste',ASAAS_API_BASE_URL:'https://api-sandbox.asaas.com/v3'};
const W='3f0c1d2e-aaaa-bbbb-cccc-123456789012';
const req=(path,method='GET',body)=>new Request('https://central'+path,{method,body:body?JSON.stringify(body):undefined});
function provider(answers){const calls=[];const f=async(url,o={})=>{const u=new URL(url);calls.push({m:o.method||'GET',p:u.pathname.replace('/v3',''),b:o.body?JSON.parse(o.body):null,k:o.headers.access_token});const a=answers[(o.method||'GET')+' '+u.pathname.replace('/v3','')];return a?Response.json(a[1],{status:a[0]}):Response.json({},{status:404})};return {f,calls}}

test('cria assinatura só com campos previstos e referência do Blindora',async()=>{
 const {f,calls}=provider({'POST /subscriptions':[200,{id:'sub_1',segredo:'x'}]});
 const ok=await handleBlindora(req('/subscriptions','POST',{customer:'cus_1',value:39.9,nextDueDate:'2026-12-26',externalReference:`blindora:${W}:pro`,split:[{walletId:'outro'}],billingType:'PIX'}),env,f);
 assert.deepEqual(await ok.json(),{id:'sub_1'});assert.equal(calls[0].b.split,undefined);assert.equal(calls[0].b.billingType,'UNDEFINED');
 for(const bad of [{externalReference:'pedido-de-outro-sistema'},{externalReference:`blindora:${W}:pro`,value:5000},{externalReference:`blindora:${W}:pro`,value:-1}]){
  const r=await handleBlindora(req('/subscriptions','POST',{customer:'cus_1',value:39.9,nextDueDate:'2026-12-26',...bad}),env,f);assert.ok(r.status===403||r.status===422)}
 assert.equal(calls.length,1);
});
test('não consulta nem cancela assinatura de outro produto',async()=>{
 const {f,calls}=provider({'GET /subscriptions/sub_x':[200,{id:'sub_x',externalReference:'pdv-total'}],'GET /subscriptions/sub_b':[200,{id:'sub_b',externalReference:`blindora:${W}:pro`}],'DELETE /subscriptions/sub_b':[200,{deleted:true}],'GET /subscriptions/sub_b/payments':[200,{data:[{id:'pay_1',status:'CONFIRMED',creditCard:{creditCardNumber:'1234'}}]}]});
 assert.equal((await handleBlindora(req('/subscriptions/sub_x','DELETE'),env,f)).status,403);
 assert.equal((await handleBlindora(req('/subscriptions/sub_x/payments'),env,f)).status,403);
 assert.ok(!calls.some(c=>c.m==='DELETE'));
 assert.equal((await handleBlindora(req('/subscriptions/sub_b','DELETE'),env,f)).status,200);
 const p=await (await handleBlindora(req('/subscriptions/sub_b/payments'),env,f)).json();
 assert.equal(p.data[0].status,'CONFIRMED');assert.equal(p.data[0].creditCard,undefined);
 assert.equal((await handleBlindora(req('/subscriptions/nao_existe','DELETE'),env,f)).status,200);
});
test('demais operações da conta ficam fechadas e o interruptor geral vale',async()=>{
 const {f,calls}=provider({});
 for(const [p,m] of [['/transfers','POST'],['/payments','GET'],['/subscriptions','GET'],['/customers','GET'],['/subscriptions/sub_b','GET'],['/subscriptions/../transfers','DELETE']])
  assert.equal((await handleBlindora(req(p,m,m==='POST'?{}:undefined),env,f)).status,404,p);
 assert.equal(calls.length,0);
 assert.equal((await handleBlindora(req('/status'),{...env,PAYMENTS_ENABLED:'false'},f)).status,503);
});
test('chave recusada no Asaas não vaza e a rota não existe para o público',async()=>{
 const {f}=provider({'GET /customers':[401,{errors:[{description:'chave-de-teste inválida'}]}]});
 const r=await handleBlindora(req('/status'),env,f);assert.equal(r.status,502);assert.ok(!(await r.text()).includes('chave-de-teste'));
 assert.equal(typeof blindora.fetch,'function');
 assert.equal((await worker.fetch(req('/subscriptions','POST',{}),env,{waitUntil(){}})).status,404);
});
