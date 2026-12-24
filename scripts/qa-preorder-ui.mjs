import {JSDOM} from 'jsdom';import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';import assert from 'node:assert/strict';
const read=p=>readFileSync(p,'utf8'),html=read('menu/index.html'),tick=()=>new Promise(r=>setTimeout(r,25));
const id='33333333-3333-4333-8333-333333333333',rev='44444444-4444-4444-8444-444444444444',at='2026-11-05T11:30:00Z';
let product={id,sku:'UMMA-CAFE-MANTI',name_ru:'Манты',name_en:'Manti',name_vi:'Bánh Manti',price_vnd:90000,stockManaged:true,available:3,plannedQuantity:10,plannedAvailable:7,plannedReadyAt:at,planRevision:rev},calls=[],lost=true,stockChecksPaused=false;
const dom=new JSDOM(html,{url:'https://qa.invalid/menu/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){w.AbortSignal=AbortSignal;w.localStorage.setItem('umma-menu-language','ru');w.HTMLDialogElement.prototype.show=w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},set fillStyle(v){}});w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/png;base64,AA==';w.eval(read('js/cafe/public-menu-i18n.js'));w.eval(read('js/vendor/qrcode-generator.js'));w.eval(read('js/cafe/public-menu-extras.js'));
w.fetch=async(url,o)=>{if(!o?.body)return new Response(JSON.stringify({ok:true,products:[product],stockChecksPaused}));const b=JSON.parse(o.body);calls.push(b);if(b.action==='create'&&lost){lost=false;throw Error('Lost response');}return new Response(JSON.stringify({ok:true,order:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orderNumber:123,totalVnd:90000,paymentMethod:'cash',paymentStatus:'pending',status:'pending',preorderWaiting:true,preorderExpectedAt:at}}));};}});
const w=dom.window,d=w.document;w.eval(read('js/cafe/order-inbox.js'));await tick();assert.equal(d.querySelectorAll('[data-card]').length,1);const future=d.querySelector('[data-card]');assert.match(future.textContent,/Предзаказать/);assert.match(future.textContent,/18:30/);assert.match(future.textContent,/Будет готово к/);assert.match(future.querySelector('.cafe-low-stock').textContent,/Осталось 3 порции/);assert.match(future.querySelector('.cafe-preorder-card').textContent,/Порций для предзаказа: 7/);assert.match(d.querySelector('[data-card="'+id+'"] .cafe-preorder-card').textContent,/Порций для предзаказа: 7/);future.querySelector('[data-change="1"][data-id*="~"]').click();d.getElementById('openCart').click();assert.match(d.getElementById('cartBatchHint').textContent,/Весь заказ.*18:30/);assert.match(d.getElementById('cartItems').textContent,/Готовится/);
// The same dish cannot accidentally be ordered from two batches with one product id.
d.querySelector('[data-card="'+id+'"] [data-change="1"]').click();assert.match(d.getElementById('result').textContent,/одну будущую партию/);
d.getElementById('continueCheckout').click();d.querySelector('[name=checkoutOrderMode][value=pickup]').click();d.getElementById('checkoutNext').click();d.querySelector('[name=paymentMethod][value=cash]').click();
const submit=()=>d.getElementById('form').dispatchEvent(new w.Event('submit',{cancelable:true}));submit();await tick();submit();await tick();assert.equal(calls[0].items[0].productId,id);assert.equal(calls[0].items[0].planRevision,rev);assert.equal(calls[0].requestKey,calls[1].requestKey);assert.equal(d.getElementById('orderState').textContent,'Ожидаем подтверждение оплаты');assert.match(d.getElementById('receiptHint').textContent,/Назовите сотруднику ваш номер заказа/);w.eval("receiptUpdated(Object.assign(lastOrder,{paymentStatus:'paid'}))");assert.match(d.getElementById('orderState').textContent,/Предзаказ.*18:30/);assert.match(d.getElementById('receiptHint').textContent,/Сообщим/);
// New batch revision never silently changes an existing cart's promise; stale item remains removable.
d.getElementById('newOrder').click();d.querySelector('[data-card] [data-change="1"][data-id*="~"]').click();product={...product,planRevision:'55555555-5555-4555-8555-555555555555'};await w.eval('refreshAvailability()');d.getElementById('openCart').click();assert.equal(d.getElementById('submit').disabled,true);assert.equal(d.querySelectorAll('#cartItems .cart-row').length,1);d.querySelector('#cartItems [data-change="-1"]').click();assert.equal(d.querySelectorAll('#cartItems .cart-row').length,0);d.getElementById('closeCart').click();
// Sold-out ready portions cannot be ordered now; the valid future batch stays available.
product={...product,available:0,plannedAvailable:4};await w.eval('refreshAvailability()');
assert.equal(d.querySelectorAll('[data-card]').length,1);
assert.equal(d.querySelector('.cafe-low-stock'),null);
assert.equal(d.querySelector('[data-card] [data-change="1"][data-id="'+id+'"]'),null,'zero ready stock cannot be ordered');
assert.match(d.querySelector('.cafe-preorder-card').textContent,/Порций для предзаказа: 4/);
const localToday=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
product={...product,plannedReadyAt:localToday+'T15:00:00+07:00'};
await w.eval('refreshAvailability()');
assert.match(d.querySelector('.cafe-preorder-card strong').textContent,/^Будет готово сегодня к 15:00$/);
assert.equal(d.querySelector('.cafe-preorder-action').textContent,'Предзаказать');
// Standard cards show a low-stock warning only for 1–3 portions; higher counts are not published.
const plannedOffer=product;
product={...product,available:6,plannedQuantity:0,plannedAvailable:0,planRevision:null};
await w.eval('refreshAvailability()');
assert.equal(d.querySelector('[data-card] .cafe-low-stock'),null);assert.ok(d.querySelector('[data-card] [data-change="1"]'));
stockChecksPaused=true;
product={...product,stockManaged:false,available:99};
await w.eval('refreshAvailability()');
assert.equal(d.querySelector('[data-card] .cafe-low-stock'),null);
assert.ok(d.querySelector('[data-card] [data-change="1"]'));
stockChecksPaused=false;
product={...product,stockManaged:true,available:6};
await w.eval('refreshAvailability()');
assert.equal(d.querySelector('[data-card] .cafe-low-stock'),null);assert.ok(d.querySelector('[data-card] [data-change="1"]'));
product=plannedOffer;
await w.eval('refreshAvailability()');
// Exact public screen, synthetic data, no live ordering or requests in the preview.
const preview=new JSDOM(dom.serialize().replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''));preview.window.document.getElementById('receiptButton').hidden=true;preview.window.document.querySelector('dialog').removeAttribute('open');mkdirSync('preview-dist/preorder',{recursive:true});writeFileSync('preview-dist/preorder/index.html',preview.serialize().replaceAll('https://qa.invalid/','/'));cpSync('css','preview-dist/css',{recursive:true});cpSync('logo','preview-dist/logo',{recursive:true});w.close();preview.window.close();console.log('PASS preorder UI: ready/future cards, VN time, cart promise, exact batch payload, same-dish guard, durable retry, receipt waiting state, stale-batch removal and synthetic preview.');
