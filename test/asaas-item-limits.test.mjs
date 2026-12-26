import test from 'node:test';
import assert from 'node:assert/strict';
import {createCheckout,checkoutItemText} from '../src/asaas.mjs';
import {CATALOG_DRAFTS} from '../src/catalog-drafts.mjs';
const env={ASAAS_API_KEY:'k',ASAAS_API_BASE_URL:'https://api-sandbox.asaas.com/v3',PUBLIC_BASE_URL:'https://central.example.com/'};
const order={id:'pedido-1',sale_type:'one_time',amount_cents:3990};
// Mesma regra da API: nome até 30 e descrição até 150 caracteres.
const provider=async(_u,o)=>{const i=JSON.parse(o.body).items[0];
 return i.name.length>30||i.description.length>150||!i.name?Response.json({errors:[{code:'invalid_object',description:'O campo description só pode conter no máximo 150 caracteres.'}]},{status:400}):Response.json({id:'checkout_12345'})};
test('todo o catálogo cabe nos limites do item no Asaas',async()=>{
 const long={name:'Obra na Mão — Gestão de Obras (Licença Anual)',description:'Sistema para obras. '.repeat(25)};
 for(const o of [long,{name:'PDV Nexus',description:'x'.repeat(476)},...CATALOG_DRAFTS])assert.equal((await createCheckout(env,provider,order,o)).id,'checkout_12345',o.name);
});
test('nome fica legível e texto curto não muda',()=>{
 assert.equal(checkoutItemText({name:'Obra na Mão — Gestão de Obras (Licença Anual)'}).name,'Obra na Mão');
 assert.equal(checkoutItemText({name:'PDV ArtiSys — Bares, Restaurantes e Lanchonetes'}).name,'PDV ArtiSys');
 assert.deepEqual(checkoutItemText({name:'PDV TOTAL — Mensal',description:'Assinatura mensal'}),{name:'PDV TOTAL — Mensal',description:'Assinatura mensal'});
});
test('recusa do Asaas guarda o motivo para a auditoria',async()=>{
 const refuse=async()=>Response.json({errors:[{code:'invalid_object',description:'Motivo real do Asaas'}]},{status:400});
 await assert.rejects(createCheckout(env,refuse,order,{name:'PDV Nexus'}),e=>e.message==='asaas_checkout_rejected'&&e.reason==='Motivo real do Asaas');
});
