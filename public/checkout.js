const el=id=>document.getElementById(id);
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money=x=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format((Number(x)||0)/100);
const p=new URLSearchParams(location.search),selected=p.get('oferta'),id=p.get('id'),buyerBinding=p.get('buyer');
function bindingEmail(ticket){
 try{
  if(!ticket||!/^[A-Za-z0-9_-]{40,1200}\.[0-9a-f]{64}$/.test(ticket))return '';
  const base=ticket.split('.')[0].replace(/-/g,'+').replace(/_/g,'/');
  const data=JSON.parse(atob(base.padEnd(Math.ceil(base.length/4)*4,'=')));
  return typeof data.e==='string'&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.e)?data.e:'';
 }catch{return '';}
}
const errorMessages={
 invalid_coupon:'Este cupom não existe ou já venceu. Confira o código ou siga sem cupom.',
 invalid_order:'Confira o nome e o e-mail e tente de novo.',
 invalid_email:'Confira o e-mail e tente de novo.',
 too_many_attempts:'Foram muitas tentativas. Espere uma hora ou chame no WhatsApp.',
 offer_not_available:'Este sistema não está à venda agora. Chame no WhatsApp para ver as opções.',
 asaas_pix_key_required:'O Pix está temporariamente indisponível porque a loja ainda precisa cadastrar sua chave no Asaas. Você pode continuar com cartão de crédito.',
 asaas_checkout_rejected:'O provedor recusou os dados desta tentativa. Tente pagar com cartão ou entre em contato com o suporte.',
 checkout_requires_reconciliation:'Estamos verificando a tentativa anterior com o provedor. Por segurança, não criaremos outra cobrança até a conferência.',
 checkout_in_progress:'O checkout está sendo preparado. Aguarde antes de tentar novamente.',
 mercadopago_unavailable:'O Mercado Pago não respondeu agora. Nada foi cobrado. Tente de novo em instantes.',
 mercadopago_not_configured:'Pagamento temporariamente indisponível. Entre em contato com o suporte.',
 asaas_not_configured:'Pagamento temporariamente indisponível. Entre em contato com o suporte.',
 internal_error:'Não foi possível concluir agora. Confira a situação do pedido antes de tentar novamente.'
};
const friendlyError=e=>errorMessages[String(e?.message||e)]||'Não deu certo agora. Tente de novo ou chame no WhatsApp.';
// O aviso aparece perto do botão que a pessoa acabou de tocar; sem formulário na tela, no fim da página.
const showAlert=text=>{
 const box=el('form-alert')||el('alert');
 for(const id of ['form-alert','alert'])if(el(id)){el(id).hidden=true;el(id).textContent='';}
 if(text){box.hidden=false;box.textContent=text;box.scrollIntoView({block:'center'});}
};
const notify=e=>showAlert(friendlyError(e));
// Mercado Pago é o meio padrão. O Asaas só aparece se a porta do Mercado Pago não estiver ligada.
const RETRYABLE=['mercadopago_unavailable','asaas_pix_key_required','asaas_checkout_rejected'];
let onlineProvider='mercadopago';
const retryLabel=()=>onlineProvider==='mercadopago'?'Pagar com Pix ou cartão':'Continuar com cartão de crédito';
async function retryPayment(orderId,code){
 const button=el('retry-card');if(button)button.disabled=true;
 try{
  const checkout=await api('/v1/orders/'+orderId+'/checkout','POST',{provider:onlineProvider,paymentMethod:onlineProvider==='asaas'?'credit_card':'default'},code);
  if(checkout.checkoutUrl){location.assign(checkout.checkoutUrl);return;}
  await showOrder(orderId,code);
 }catch(e){notify(e);const button=el('retry-card');if(button)button.disabled=false;}
}
// Fica no navegador por 30 dias: quem paga o Pix no app do banco volta por outra aba e ainda abre o pedido.
const KEY='artisys-order-',KEEP_MS=30*86400000;
function saved(id){
 try{
  const item=JSON.parse(localStorage.getItem(KEY+id)||'null');
  if(item&&Date.now()-item.at<KEEP_MS)return item.code;
  localStorage.removeItem(KEY+id);
 }catch{/* navegador sem armazenamento: segue para a aba atual */}
 try{return sessionStorage.getItem(KEY+id)||'';}catch{return '';}
}
function store(id,code){
 try{localStorage.setItem(KEY+id,JSON.stringify({code,at:Date.now()}));return;}catch{/* cai para a aba atual */}
 try{sessionStorage.setItem(KEY+id,code);}catch{/* o pedido ainda abre confirmando o e-mail */}
}
const forget=id=>{for(const kind of ['localStorage','sessionStorage'])try{globalThis[kind].removeItem(KEY+id);}catch{/* nada a limpar */}};
const whatsapp=text=>'https://wa.me/5516982338805?text='+encodeURIComponent(text);
async function api(path,method='GET',body=null,code=''){
 const r=await fetch(path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(code?{authorization:'Bearer '+code}:{})},
  ...(body?{body:JSON.stringify(body)}:{})});
 const data=await r.json().catch(()=>({}));
 if(!r.ok)throw new Error(data.error||'Falha ao conectar');
 return data;
}
function recoveryForm(orderId){
 document.title='Abrir pedido · ArtiSys';
 el('content').innerHTML='<section class="order"><h1>Abra o seu pedido</h1><p>Digite o e-mail usado na compra para ver o pagamento e baixar o sistema.</p>'+
  '<form id="email-form"><label>E-mail da compra<input name="email" type="email" autocomplete="email" inputmode="email" required></label><p class="alert" id="form-alert" role="alert" hidden></p><button class="primary">Abrir pedido</button></form>'+
  '<details><summary>Tenho o código de acesso</summary><form id="restore-form"><label>Código de acesso<input name="code" type="password" minlength="64" maxlength="64" required autocomplete="off" pattern="[a-f0-9]{64}"></label><button class="secondary">Abrir com o código</button></form></details>'+
  '<p class="hint">Não conseguiu? <a href="'+esc(whatsapp('Olá, preciso de ajuda para abrir meu pedido '+orderId))+'" rel="noreferrer">Chame no WhatsApp</a> e informe o pedido '+esc(orderId.slice(0,8))+'.</p></section>';
 const wrong=e=>showAlert(e.message==='order_not_found'?'Os dados não conferem com este pedido. Confira e tente de novo.':friendlyError(e));
 el('email-form').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.target.querySelector('button');button.disabled=true;
  try{const found=await api('/v1/orders/'+orderId+'/recover','POST',{email:new FormData(event.target).get('email')});
   store(orderId,found.orderAccessToken);showAlert('');await showOrder(orderId,found.orderAccessToken);}
  catch(e){wrong(e);button.disabled=false;}
 });
 el('restore-form').addEventListener('submit',async event=>{
  event.preventDefault();const code=new FormData(event.target).get('code');
  try{await api('/v1/orders/'+orderId,'GET',null,code);store(orderId,code);showAlert('');showOrder(orderId,code);}
  catch(e){wrong(e);}
 });
}
function accessPanel(code){
 return '<details><summary>Abrir em outro aparelho</summary><p class="hint">Abra o endereço desta página no outro aparelho e confirme o e-mail da compra. Se preferir, use este código de acesso. Não compartilhe.</p>'+
  '<code class="code">'+esc(code)+'</code><button type="button" class="secondary" id="copy-access">Copiar código</button></details>';
}
function copyAccess(code){
 const button=el('copy-access');
 if(button)button.addEventListener('click',async()=>{
  try{await navigator.clipboard.writeText(code);button.textContent='Código copiado';}
  catch{button.textContent='Selecione e copie o código exibido acima';}
 });
}
const LICENSED=new Set(['pdv-artisys-restaurantes','obra-na-mao','artisys-sistema-financeiro']);
const providerName=x=>x==='mercadopago'?'Mercado Pago':'Asaas';
const licenseText={sent:'O código da licença foi enviado para o seu e-mail. Confira também o spam.',sending:'Estamos enviando o código da licença para o seu e-mail.',manual:'A ArtiSys vai enviar o código da licença para o seu e-mail. Você já pode baixar o instalador.'};
// Foto e textos curtos de venda. Oferta fora desta lista usa a descrição cadastrada no painel.
const SHOWCASE={
 'obra-na-mao':{title:'Obra na Mão',line:'Gestão de obras no computador e no celular',image:'obra-na-mao',alt:'Painel do Obra na Mão com contas, caixa dos próximos 30 dias e resultado do mês',
  points:['Diário de obra pelo celular, com PDF para o cliente','Material que entrou, saiu e sobrou em cada obra','Medições, contas, caixa e lucro por obra'],
  quote:['Muito bom, fácil, rápido e objetivo.','Cliente do Obra na Mão']},
 'pdv-artisys-restaurantes':{title:'PDV ArtiSys',line:'Para bares, restaurantes e lanchonetes',image:'pdv-artisys',whole:true,alt:'PDV ArtiSys em um notebook, com balança, gaveta e leitor de código',
  points:['Caixa, mesas, comandas e delivery','Pedido vai direto para a tela da cozinha','Estoque, fichas técnicas e relatórios']},
 'artisys-sistema-financeiro':{title:'ArtiSys Financeiro',line:'Financeiro e CRM no mesmo aplicativo',image:'financeiro',alt:'Painel do ArtiSys Financeiro com saldo, contas a pagar e a receber',
  points:['Contas a pagar e receber, caixa e DRE','Importação de extrato e conciliação','Funil de vendas e propostas']}
};
// Descrição importada pode vir cortada no meio do último item: esse pedaço não é exibido.
function included(text){
 const value=String(text||'').trim(),parts=value.split(';').map(x=>x.trim()).filter(Boolean);
 if(parts.length>2&&!/[.!?]$/.test(value))parts.pop();
 return parts.map(x=>x.replace(/\.$/,'')).map(x=>x.charAt(0).toUpperCase()+x.slice(1));
}
const picture=show=>show?'<figure class="shot'+(show.whole?' whole':'')+'"><img src="/assets/checkout/'+show.image+'.webp" width="960" height="'+(show.whole?540:600)+'" alt="'+esc(show.alt)+'"></figure>':'';
function saleTerms(offer){
 return offer.id==='obra-na-mao'?'Licença anual: vale por 1 ano, sem mensalidade.':offer.saleType==='one_time'?'Pagamento único, sem mensalidade.':onlineProvider==='mercadopago'?(offer.saleType==='yearly'?'Vale por 12 meses':'Vale por 1 mês')+', sem cobrança automática depois.':'Assinatura '+offer.saleType;
}
async function catalog(){
 try{
  const [result,health]=await Promise.all([api('/v1/catalog'),api('/healthz')]);
  const offers=result.offers||[],offer=offers.find(x=>x.id===selected);
  onlineProvider=health.mercadoPagoConfigured?'mercadopago':'asaas';
  if(!offer){
   el('content').innerHTML='<h1>Escolha o seu sistema</h1>'+(offers.length
    ?'<div class="offers">'+offers.map(x=>{const show=SHOWCASE[x.id],items=included(x.description);return '<article>'+picture(show)+'<h2>'+esc(show?.title||x.name)+'</h2>'+
      (show?'<p>'+esc(show.line)+'</p>':'<p class="hint">'+esc(items.join('; '))+'</p>')+'<div><p class="price">'+money(x.priceCents)+'</p><p class="terms">'+esc(saleTerms(x))+'</p></div><a class="primary" href="/comprar?oferta='+encodeURIComponent(x.id)+'">Comprar</a>'+
      (show&&items.length?'<details><summary>Ver tudo que está incluso</summary><ul class="all">'+items.map(i=>'<li>'+esc(i)+'</li>').join('')+'</ul></details>':'')+'</article>';}).join('')+'</div>'
    :'<p>Nenhum sistema está à venda por aqui agora. <a href="'+esc(whatsapp('Olá, quero comprar um sistema da ArtiSys.'))+'" rel="noreferrer">Chame no WhatsApp</a>.</p>');
   return;
  }
  const hub=offer.productId==='hubestudos-subscription'||offer.productId.startsWith('hubestudos-course-');
  const buyerEmail=hub?bindingEmail(buyerBinding):'';
  if(hub&&!buyerEmail){
   el('content').innerHTML='<section class="order"><h1>Compra vinculada à sua conta</h1><p>Para comprar este curso, entre no HubEstudos e escolha a oferta pelo catálogo da sua conta. Assim, o acesso será liberado na conta correta.</p></section>';
   return;
  }
  const show=SHOWCASE[offer.id],title=show?.title||offer.name,items=included(offer.description);
  document.title='Comprar '+title+' · ArtiSys';
  const available=health.paymentsEnabled===true,licensed=LICENSED.has(offer.productId),download=offer.deliveryMode==='download';
  const variants=offer.variants||[],variantName=x=>x.platform+' · versão '+x.version;
  const paymentTypes=[
   ...(health.mercadoPagoConfigured?[['mercadopago','Pix ou cartão — Mercado Pago']]:health.gatewayConfigured?[['asaas',(health.asaasPixEnabled?'Pix ou cartão':'Cartão de crédito')+' — Asaas']]:[]),
   ...(health.manualPixConfigured?[['manual_pix','Pix manual (conferência administrativa)']]:[])
  ];
  // Escolha com uma opção só vira informação; com duas ou mais, continua sendo campo.
  const variantField=variants.length>1?'<label>Seu computador<select name="variantId" required>'+variants.map(x=>'<option value="'+esc(x.id)+'">'+esc(variantName(x))+'</option>').join('')+'</select></label>'
   :variants.length?'<input type="hidden" name="variantId" value="'+esc(variants[0].id)+'">':'';
  const paymentField=paymentTypes.length>1?'<label>Forma de pagamento<select name="provider" required>'+paymentTypes.map(([id,name])=>'<option value="'+id+'">'+esc(name)+'</option>').join('')+'</select></label>'
   :paymentTypes.length?'<input type="hidden" name="provider" value="'+paymentTypes[0][0]+'">':'';
  const can=available&&paymentTypes.length>0;
  const question=whatsapp('Olá, estou na página de compra do '+title+' e tenho uma dúvida.');
  el('content').innerHTML='<div class="buy"><section class="product">'+picture(show)+'<div><h1>'+esc(title)+'</h1>'+(show?'<p class="hint">'+esc(show.line)+'</p>':'')+'</div>'+
   '<div><p class="price" id="price">'+money(offer.priceCents)+'</p><p class="terms">'+esc(saleTerms(offer))+'</p></div>'+
   (show?'<ul class="ticks">'+show.points.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>':'')+
   (items.length>2?'<details><summary>Ver tudo que está incluso</summary><ul class="all">'+items.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></details>':show?'':'<p>'+esc(offer.description)+'</p>')+'</section>'+
   '<section class="panel">'+(!can?'<h2>Compra indisponível no momento</h2><p>Fale com a gente e resolvemos por lá.</p><a class="primary" href="'+esc(question)+'" rel="noreferrer">Chamar no WhatsApp</a>':
    '<h2>Seus dados</h2><form id="buy-form"><label>Nome<input name="name" autocomplete="name" required maxlength="120"></label>'+
    '<label>E-mail<input name="email" type="email" inputmode="email" autocomplete="email" required '+(hub?'readonly value="'+esc(buyerEmail)+'"':'')+(licensed?' aria-describedby="email-hint"':'')+'>'+(licensed?'<span class="hint" id="email-hint">O código da licença vai para este e-mail.</span>':'')+'</label>'+variantField+paymentField+
    '<details id="coupon"><summary>Tenho um cupom</summary><div class="coupon"><input name="couponCode" aria-label="Cupom" autocapitalize="characters" autocomplete="off" maxlength="60"><button type="button" class="secondary" id="apply-coupon">Aplicar</button></div><p id="coupon-result" role="status"></p></details>'+
    '<p class="alert" id="form-alert" role="alert" hidden></p>'+
    '<div class="paybar"><button class="primary" id="pay"></button></div></form>'+
    '<ul class="trust">'+(health.mercadoPagoConfigured?'<li><b>Pagamento pelo Mercado Pago.</b> No cartão, as parcelas e os juros aparecem lá.</li>':'')+
     (variants.length===1?'<li><b>Para '+esc(variants[0].platform)+'.</b> Versão '+esc(variants[0].version)+'.</li>':'')+
     '<li><b>7 dias para desistir da compra.</b> É só avisar pelo WhatsApp.</li>'+
     '<li><b>Ficou com dúvida?</b> <a href="'+esc(question)+'" rel="noreferrer">Chame no WhatsApp</a></li></ul>')+'</section>'+
   '<section class="after">'+(can&&download?'<div><h2>Depois do pagamento</h2></div><ol class="steps"><li>O pagamento é confirmado<span>A página do seu pedido se atualiza sozinha.</span></li><li>Você baixa o sistema<span>O botão de baixar aparece no seu pedido.</span></li>'+(licensed?'<li>O código da licença chega no seu e-mail<span>Use o código para ativar o sistema.</span></li>':'')+'</ol>':'')+
    (show?.quote?'<blockquote class="quote"><p>“'+esc(show.quote[0])+'”</p><footer>'+esc(show.quote[1])+'</footer></blockquote>':'')+
    '<p class="hint">Mais de 150 sistemas vendidos, com reputação verde no Mercado Livre.</p></section></div>';
  const form=el('buy-form');if(!form)return;
  document.body.classList.add('has-paybar');
  const pay=el('pay'),couponInput=form.elements.couponCode,couponStatus=el('coupon-result');let coupon=null;
  const label=()=>{
   const cents=coupon?coupon.priceCents:offer.priceCents,provider=form.elements.provider.value;
   pay.textContent='Pagar '+money(cents)+(provider==='manual_pix'?' com Pix':provider==='asaas'&&!health.asaasPixEnabled?' com cartão':' com Pix ou cartão');
   el('price').innerHTML=(coupon?'<s>'+money(offer.priceCents)+'</s>':'')+money(cents);
  };
  const couponMessage=(text,ok)=>{couponStatus.textContent=text;couponStatus.className=ok?'ok':'alert';couponInput.setAttribute('aria-invalid',String(!ok&&!!text));};
  // Devolve falso só quando o cupom digitado não vale; assim ninguém paga o preço cheio sem perceber.
  async function applyCoupon(){
   const code=couponInput.value.trim().toUpperCase();
   if(!code){coupon=null;couponMessage('',true);label();return true;}
   if(coupon?.code===code)return true;
   try{
    coupon=await api('/v1/coupons/check','POST',{offerId:offer.id,code});
    couponMessage('Cupom aplicado: '+coupon.percentOff+'% de desconto.',true);label();return true;
   }catch(e){coupon=null;couponMessage(friendlyError(e),false);el('coupon').open=true;couponInput.focus();label();return false;}
  }
  label();
  if(form.elements.provider.tagName==='SELECT')form.elements.provider.addEventListener('change',label);
  couponInput.addEventListener('input',()=>{if(coupon){coupon=null;label();}couponMessage('',true);});
  couponInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();applyCoupon();}});
  el('apply-coupon').addEventListener('click',applyCoupon);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(pay.disabled)return;
   showAlert('');pay.disabled=true;pay.textContent='Abrindo o pagamento…';
   let orderId='',code='';
   try{
    if(!await applyCoupon()){pay.disabled=false;return;}
    pay.textContent='Abrindo o pagamento…';
    const f=new FormData(form),provider=f.get('provider');
    const created=await api('/v1/orders','POST',{
     offerId:offer.id,email:f.get('email'),name:f.get('name'),couponCode:coupon?.code||'',
     ...(hub?{buyerBinding}:{}),
     variantId:f.get('variantId')||undefined,idempotencyKey:crypto.randomUUID()+'-'+crypto.randomUUID()
    });
    orderId=created.order.id;code=created.orderAccessToken;
    store(orderId,code);
    history.replaceState(null,'','/pedido?id='+encodeURIComponent(orderId));
    const checkout=await api('/v1/orders/'+orderId+'/checkout','POST',{provider,paymentMethod:'default'},code);
    document.body.classList.remove('has-paybar');
    if(checkout.checkoutUrl){
     // O link fica na tela para navegadores que impedem a troca automática de domínio.
     el('content').innerHTML='<section class="order"><h1>Abrindo o '+providerName(provider)+'…</h1><p>Se a página não abrir sozinha, toque no botão.</p><a class="primary" href="'+esc(checkout.checkoutUrl)+'" rel="noreferrer">Ir para o pagamento</a></section>';
     location.assign(checkout.checkoutUrl);
     return;
    }
    await showOrder(orderId,code,checkout.manualPixKey||'');
   }catch(e){
    if(orderId){await showOrder(orderId,code);notify(e);return;}
    notify(e);pay.disabled=false;label();
   }
  });
 }catch(e){el('content').innerHTML='<section class="order"><h1>A página não carregou</h1><p>Confira a internet e tente de novo.</p><button class="primary" id="reload" type="button">Tentar de novo</button></section>';el('reload').addEventListener('click',()=>location.reload());}
}
// Acompanha o pedido até o pagamento e a entrega, sem o cliente precisar atualizar a página.
const WATCH_MS=20000,WATCH_LIMIT=45;
let watchTimer=null;
const orderStage=o=>[o.status,o.checkoutState,o.fulfillmentStatus,o.license].join('|');
const waiting=o=>(o.status==='pending'&&!!o.checkoutUrl)||(o.status==='paid'&&(o.fulfillmentStatus==='pending'||o.license==='sending'));
function watchOrder(orderId,code,order,left=WATCH_LIMIT){
 clearTimeout(watchTimer);
 if(!waiting(order)||left<1)return;
 watchTimer=setTimeout(async()=>{
  if(document.hidden){watchOrder(orderId,code,order,left);return;}
  try{
   const next=(await api('/v1/orders/'+orderId,'GET',null,code)).order;
   if(orderStage(next)!==orderStage(order)){showOrder(orderId,code);return;}
  }catch{/* sem rede: tenta de novo na próxima volta */}
  watchOrder(orderId,code,order,left-1);
 },WATCH_MS);
}
async function showOrder(orderId,code,pixKey=''){
 if(!code){recoveryForm(orderId);return;}
 try{
  const o=(await api('/v1/orders/'+orderId,'GET',null,code)).order;
  if(o.status==='pending'&&o.checkoutState==='not_started')onlineProvider=(await api('/healthz')).mercadoPagoConfigured?'mercadopago':'asaas';
  document.body.classList.remove('has-paybar');
  const show=SHOWCASE[o.offerId],name=show?.title||o.productId;
  const labels={pending:'Falta só o pagamento',paid:'Pagamento confirmado',expired:'O prazo para pagar acabou',canceled:'Compra cancelada',refunded:'Pagamento devolvido'};
  const ready=o.status==='paid'&&o.fulfillmentStatus==='delivered'&&o.downloadName;
  const again=['expired','canceled'].includes(o.status);
  const note=o.status==='paid'?(ready?'Tudo certo com a sua compra. Agora é só baixar e instalar.':'Estamos preparando a sua entrega. Esta página se atualiza sozinha.'):
   o.status==='refunded'?'O valor volta pela mesma forma de pagamento.':again?'Nada foi cobrado. Você pode fazer a compra de novo.':
   o.checkoutState==='verifying'?'Estamos conferindo a tentativa anterior. Não pague de novo antes disso.':o.checkoutState==='not_started'?'Toque no botão para pagar.':'Já pagou? A confirmação aparece aqui sozinha, em geral em poucos minutos.';
  document.title=(labels[o.status]||'Pedido')+' · ArtiSys';
  el('content').innerHTML='<section class="order"><div class="state'+(o.status==='paid'?' paid':'')+'"><h1>'+esc(labels[o.status]||o.status)+'</h1><p>'+esc(note)+'</p></div>'+
    (pixKey?'<div class="panel"><h2>Chave Pix</h2><code class="code">'+esc(pixKey)+'</code><p class="hint">A liberação acontece depois que a ArtiSys confere o Pix.</p></div>':'')+
    (o.checkoutUrl&&o.status==='pending'?'<a class="primary" href="'+esc(o.checkoutUrl)+'" rel="noreferrer">Pagar '+money(o.amountCents)+'</a>':'')+
    (o.status==='pending'&&o.checkoutState==='not_started'?'<button id="retry-card" class="primary" type="button">'+retryLabel()+'</button>':'')+
    (again&&o.offerId?'<a class="primary" href="/comprar?oferta='+encodeURIComponent(o.offerId)+'">Comprar de novo</a>':'')+
    (ready?'<button class="primary" id="download" type="button">Baixar o sistema</button><ol class="steps"><li>Abra o arquivo baixado<span>'+esc(o.downloadName)+'</span></li><li>Siga a instalação na tela</li>'+(licenseText[o.license]?'<li>Ative com o código da licença<span>'+esc(licenseText[o.license])+'</span></li>':'')+'</ol>':licenseText[o.license]?'<p>'+esc(licenseText[o.license])+'</p>':'')+
    '<p class="alert" id="form-alert" role="alert" hidden></p>'+
    '<dl class="facts"><div><dt>Sistema</dt><dd>'+esc(name)+'</dd></div><div><dt>Valor</dt><dd>'+money(o.amountCents)+'</dd></div>'+(o.platform?'<div><dt>Versão</dt><dd>'+esc(o.platform)+(o.version?' · '+esc(o.version):'')+'</dd></div>':'')+'<div><dt>Pedido</dt><dd>'+esc(orderId)+'</dd></div></dl>'+
    '<button class="secondary" id="refresh" type="button">Atualizar situação</button>'+accessPanel(code)+
    '<p class="hint">Precisa de ajuda? <a href="'+esc(whatsapp('Olá, preciso de ajuda com meu pedido '+orderId+' ('+name+').'))+'" rel="noreferrer">Chame no WhatsApp</a></p></section>';
  copyAccess(code);
  watchOrder(orderId,code,o);
  el('refresh').addEventListener('click',()=>showOrder(orderId,code));
  if(el('retry-card'))el('retry-card').addEventListener('click',()=>retryPayment(orderId,code));
  if(ready)el('download').addEventListener('click',()=>{
   // Form POST: navegador faz streaming sem carregar instaladores de 100+ MB na memória.
   const form=document.createElement('form');
   form.method='POST';form.action='/v1/orders/'+encodeURIComponent(orderId)+'/download';
   form.style.display='none';
   const input=document.createElement('input');input.type='hidden';input.name='accessCode';input.value=code;
   form.append(input);document.body.append(form);form.submit();form.remove();
  });
 }catch(e){if(e.message==='order_not_found'){forget(orderId);recoveryForm(orderId);}else{if(el('content').querySelector('.loading'))el('content').innerHTML='<section class="order"><h1>Não conseguimos abrir o pedido agora</h1><p>Confira a internet e atualize a página.</p></section>';notify(e);}}
}
// Link do e-mail de lembrete: guarda o acesso e tira o código da barra de endereço.
function codeFromLink(){
 const code=location.hash.match(/^#acesso=([a-f0-9]{64})$/)?.[1];
 if(!code||!id)return '';
 history.replaceState(null,'',location.pathname+location.search);
 store(id,code);return code;
}
if(id)showOrder(id,codeFromLink()||saved(id));else catalog();
