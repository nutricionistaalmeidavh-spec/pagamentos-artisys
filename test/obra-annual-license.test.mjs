import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {CATALOG_DRAFTS} from '../src/catalog-drafts.mjs';

test('Obra na Mão é licença anual no nome da oferta e na tela de compra',()=>{
 const offer=CATALOG_DRAFTS.find(x=>x.id==='obra-na-mao');
 assert.match(offer.name,/Licença Anual/);
 assert.doesNotMatch(JSON.stringify(CATALOG_DRAFTS),/vital[ií]ci/i);
 // A cobrança continua avulsa (sem renovação automática); só o texto muda.
 assert.equal(offer.saleType,'one_time');
 assert.match(readFileSync(new URL('../public/checkout.js',import.meta.url),'utf8'),/offer\.id==='obra-na-mao'\?'Licença anual/);
});
