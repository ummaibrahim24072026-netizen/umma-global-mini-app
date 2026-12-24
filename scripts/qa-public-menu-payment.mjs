import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {paymentFor} from '../supabase/functions/cafe-my-orders/payment.ts';
const read=p=>readFileSync(p,'utf8'),html=read('menu/index.html');
const product={id:'def936dc-6c57-4b06-ac32-cdf6a736c238',sku:'UMMA-CAFE-SHURPA',name_ru:'Шурпа',name_en:'Shurpa',price_vnd:90000};
const item={name_ru:'Шурпа',name_en:'Shurpa',quantity:2,unitPriceVnd:45000,lineTotalVnd:90000};
for(const method of ['cash','qr']){
 let created=0,calls=[],lost=true,paid=false,terminal=null;
 const base={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orderNumber:98765,totalVnd:90000,paymentMethod:method,paymentStatus:'pending',status:'pending',items:[item]};
 const payment=paymentFor({id:base.id,order_number:98765,total_vnd:90000,location_id:'e22788bd-4734-4b3a-911e-ba103d52617a',payment_method:'qr',payment_status:'pending',currency:'VND',status:'pending'});
 const dom=new JSDOM(html,{url:'https://example.com/menu/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.confirm=()=>assert.fail('Clearing the cart must not ask for browser confirmation');
  w.localStorage.setItem('umma-menu-language','ru');w.AbortSignal=AbortSignal;w.CSS={escape:value=>value};
  w.HTMLDialogElement.prototype.show=function(){this.open=true;};
  w.HTMLDialogElement.prototype.showModal=function(){this.dataset.testModal='true';this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;delete this.dataset.testModal;this.dispatchEvent(new w.Event('close'));};
  w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},set fillStyle(v){}});w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/png;base64,AA==';
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.eval(read('js/cafe/public-menu-i18n.js'));w.eval(read('js/cafe/product-photo.js'));w.eval(read('js/vendor/qrcode-generator.js'));w.eval(read('js/cafe/public-menu-extras.js'));
  w.fetch=async(url,options)=>{if(!options?.body)return new Response(JSON.stringify({ok:true,products:[product]}));const b=JSON.parse(options.body);calls.push(b);if(b.action==='create'){created++;if(lost){lost=false;throw Error('Simulated lost response');}return new Response(JSON.stringify({ok:true,order:base,payment:method==='qr'?payment:null}));}return new Response(JSON.stringify({ok:true,order:{...base,status:terminal||(paid?'ready':'preparing'),paymentStatus:paid?'paid':'pending',cashReceipt:paid&&method==='cash'?{tenderedVnd:100000,changeVnd:10000}:null},payment:method==='qr'&&!paid?payment:null}));};
 }});
 const w=dom.window,d=w.document;await new Promise(r=>setTimeout(r,20));
 const receiptButton=d.getElementById('receiptButton');
 const cartButton=d.getElementById('openCart'),cartCount=d.getElementById('cartCount');
 assert.equal(d.getElementById('orderBar'),null);
 assert.equal(cartButton.closest('.customer-actions').lastElementChild,cartButton);
 assert.equal(cartCount.hidden,true);
 const profile=d.getElementById('customerProfile');
 d.getElementById('openProfile').click();
 assert.equal(profile.open,true);
 assert.equal(profile.dataset.testModal,undefined);
 assert.ok(profile.matches('.customer-section'));
 assert.equal(d.getElementById('cafePage').inert,true);
 assert.equal(d.activeElement.id,'profileTitle');
 cartButton.click();
 assert.equal(profile.open,false);
 assert.equal(d.getElementById('checkout').open,true);
 assert.equal(d.getElementById('continueCheckout').disabled,true);
 d.getElementById('closeCart').click();
 assert.equal(receiptButton.classList.contains('has-active-orders'),false);
 assert.ok(receiptButton.closest('.customer-actions'));
 assert.equal(receiptButton.closest('.customer-actions'),d.getElementById('customerMessagesButton').closest('.customer-actions'));
 assert.equal(receiptButton.hidden,false);
 assert.equal(receiptButton.closest('nav').children[2].id,'nearbyCafeButton');
 assert.equal(d.getElementById('orderHistoryButton'),null);
 if(method==='cash'){
  w.eval(read('js/cafe/order-inbox.js'));
  w.eval(read('js/cafe/customer-messages.js'));
  const menuTab=d.querySelector('.dock-menu');
  const messagesTab=d.getElementById('customerMessagesButton');
  const worker=new w.EventTarget();
  Object.defineProperty(w.navigator,'serviceWorker',{value:Object.assign(worker,{ready:Promise.resolve(),controller:{postMessage(){}}})});
  w.eval(read('js/cafe/order-alerts.js'));
  const workerMessage=data=>worker.dispatchEvent(new w.MessageEvent('message',{data}));
  workerMessage({type:'UMMA_PUSH_HISTORY',messages:[{order:base}]});
  assert.equal(d.getElementById('customerChatDialog'),null,'background sync keeps the menu open');
  assert.equal(d.getElementById('ummaOrderInboxDialog'),null);
  const orderNumber='267';
  w.history.replaceState(null,'','?messages=1&order='+orderNumber);
  for(const script of ['connect-media','connect-composer','customer-connect'])w.eval(read('js/cafe/'+script+'.js'));
  const orderChat=d.getElementById('customerChatDialog');
  assert.ok(orderChat.open);
  assert.equal(w.location.search,'');
  assert.equal(d.getElementById('ummaOrderInboxDialog'),null);
  assert.equal(messagesTab.getAttribute('aria-expanded'),'true');
  assert.equal(menuTab.hasAttribute('aria-current'),false);
  assert.equal(d.getElementById('cafePage').inert,true);
  // On a cold launch the worker can replay the tapped order only after the chat opens.
  const ready={...base,orderNumber,status:'ready',paymentStatus:'paid'};
  workerMessage({type:'UMMA_PUSH_HISTORY',messages:[{order:ready}]});
  assert.match(orderChat.querySelector('.umma-chat-order-card[data-order-id="267"]').textContent,/Заказ готов/);
  const completed={...ready,status:'completed'};
  const other={...completed,orderNumber:268};
  const pushHistory={type:'UMMA_PUSH_HISTORY',messages:[{order:completed},{order:other}]};
  workerMessage(pushHistory);
  const target=orderChat.querySelector('.umma-chat-order-card[data-order-id="267"]');
  assert.ok(target);
  assert.equal(target.querySelector('.umma-chat-order-toggle').getAttribute('aria-expanded'),'true','the tapped order has its timeline expanded');
  assert.match(target.textContent,/Заказ выдан/);
  assert.ok(orderChat.querySelector('.umma-chat-order-card[data-order-id="268"] [aria-expanded=false]'));
  assert.equal(orderChat.querySelector('.connect-chat-content').hidden,false,'an order can be viewed without an existing support conversation');
  assert.equal(messagesTab.querySelector('.messages-unread').hidden,true);
  menuTab.click();
  workerMessage(pushHistory);
  assert.equal(orderChat.open,false,'history replay must not reopen the chat');
  assert.equal(menuTab.getAttribute('aria-current'),'page');
  receiptButton.click();
  assert.equal(d.getElementById('customerOrders').open,true);
  workerMessage({type:'UMMA_OPEN_INBOX'});
  assert.equal(d.getElementById('customerOrders').open,false);
  assert.equal(orderChat.open,true,'click from a legacy worker still opens the chat');
  assert.equal(d.getElementById('ummaOrderInboxDialog'),null);
  menuTab.click();
  d.getElementById('openProfile').click();
  // Notification controls now live directly inside the customer profile.
  // The separate chat-settings button/dialog was intentionally removed.
  assert.equal(d.getElementById('openChatSettings'),null);
  const settings=d.getElementById('customerChatSettings');
  assert.ok(profile.open);
  assert.ok(profile.contains(settings));
  assert.equal(settings.tagName,'DIV');
  assert.equal(settings.hidden,false);
  assert.ok(settings.querySelector('.chat-settings-notifications'));
  assert.equal(Boolean(profile.inert),false);
  assert.equal(d.activeElement.id,'profileTitle');
  profile.close();
  assert.equal(d.activeElement.id,'openProfile');
  d.getElementById('openProfile').click();
  cartButton.click();
  assert.equal(profile.open,false);
  assert.ok(d.getElementById('checkout').open);
  d.querySelector('.dock-menu').click();
  await w.ummaCustomerConnect.open();
  const chat=d.getElementById('customerChatDialog');
  assert.ok(chat.open);
  assert.equal(chat.dataset.testModal,undefined);
  assert.equal(d.getElementById('customerMessagesButton').getAttribute('aria-expanded'),'true');
  assert.equal(d.getElementById('cafePage').inert,true);
  cartButton.click();
  assert.equal(chat.open,false);
  assert.equal(d.getElementById('checkout').open,true);
  d.querySelector('.dock-menu').click();
 }
 d.querySelector(method==='cash'?'.cafe-product-photo':'.dish-link').click();
 assert.equal(d.getElementById('dishDetails').open,true);
 assert.equal(d.getElementById('dishTitle').textContent,'Шурпа');
 assert.equal(d.getElementById('dishDetails').dataset.testModal,undefined);
 assert.equal(d.getElementById('cafePage').inert,true);
 assert.equal(d.querySelector('#dishDetails .dish-detail-submit').textContent,'В корзину');
 d.querySelector('#dishDetails [data-change="1"]').click();
 assert.equal(d.querySelector('#dishDetails .cafe-card-quantity strong').textContent,'1');
 assert.equal(cartCount.hidden,false);
 assert.equal(cartCount.textContent,'1');
 assert.equal(cartButton.classList.contains('has-items'),true);
 receiptButton.click();
 assert.equal(d.getElementById('dishDetails').open,false);
 assert.equal(d.getElementById('customerOrders').open,true);
 d.querySelector('.dock-menu').click();
 assert.equal(d.getElementById('cafePage').inert,false);
 d.querySelector('.dish-link').click();
 cartButton.click();
 assert.equal(d.getElementById('dishDetails').open,false);
 assert.equal(d.getElementById('cartStep').hidden,false);
 assert.equal(d.getElementById('checkoutStep').hidden,true);
 const clearCart=d.getElementById('clearCart'),feedback=d.getElementById('cartFeedback');
 assert.equal(clearCart.hidden,false);
 clearCart.click();
 assert.equal(cartCount.hidden,true);
 assert.equal(clearCart.hidden,true);
 assert.equal(d.getElementById('continueCheckout').disabled,true);
 assert.equal(feedback.hidden,false);
 assert.equal(d.getElementById('cartFeedbackMessage').textContent,'Корзина очищена');
 d.getElementById('undoClearCart').click();
 assert.equal(cartCount.textContent,'1');
 assert.equal(feedback.hidden,true);
 assert.equal(clearCart.hidden,false);
 d.getElementById('continueCheckout').click();
 assert.equal(d.getElementById('checkoutStep').hidden,false);
 d.getElementById('backToCart').click();
 assert.equal(d.getElementById('cartStep').hidden,false);
 d.getElementById('continueCheckout').click();
 assert.equal(d.querySelector('[name=checkoutOrderMode]:checked'),null);
 assert.equal(d.querySelector('[name=paymentMethod]:checked'),null);
 assert.equal(d.getElementById('checkoutNext').disabled,true);
 assert.equal(d.getElementById('checkoutPayment').hidden,true);
 d.getElementById('form').dispatchEvent(new w.Event('submit',{cancelable:true}));
 assert.equal(created,0,'checkout cannot create an order without both choices');
 d.querySelector('[name=checkoutOrderMode][value=pickup]').click();
 assert.equal(d.getElementById('checkoutNext').disabled,false);
 d.getElementById('checkoutNext').click();
 assert.equal(d.getElementById('checkoutReceiving').hidden,true);
 assert.equal(d.getElementById('checkoutPayment').hidden,false);
 assert.equal(d.getElementById('submit').disabled,true);
 d.getElementById('form').dispatchEvent(new w.Event('submit',{cancelable:true}));
 assert.equal(created,0,'no checkout without explicit payment');
 d.querySelector('[name=paymentMethod][value='+method+']').click();
 const editMode=d.getElementById('editCheckoutMode');
 assert.equal(editMode.hidden,false);
 assert.equal(editMode.textContent,'Изменить');
 assert.equal(d.getElementById('checkoutModeSummaryName').textContent,'С собой');
 editMode.click();
 assert.equal(d.getElementById('checkoutReceiving').hidden,false);
 assert.equal(editMode.hidden,true);
 assert.equal(d.querySelector('[name=checkoutOrderMode]:checked').value,'pickup');
 assert.equal(cartCount.textContent,'1','editing receiving preserves the cart');
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 assert.equal(d.querySelector('[name=paymentMethod]:checked'),null,'changing fulfillment requires a new payment selection');
 assert.equal(d.getElementById('checkoutDeliveryRow').hidden,false);
 assert.equal(d.getElementById('checkoutNext').disabled,true,'delivery requires a confirmed quote');
 d.querySelector('[name=checkoutOrderMode][value=dine_in]').click();
 assert.equal(d.getElementById('checkoutDeliveryRow').hidden,true,'pickup or dine-in removes the delivery fee');
 assert.equal(created,0,'editing receiving never submits an order');
 d.querySelector('[name=checkoutOrderMode][value=pickup]').click();
 d.getElementById('checkoutNext').click();
 d.querySelector('[name=paymentMethod][value='+method+']').click();
 assert.equal(d.getElementById('submit').disabled,false);
 const submit=()=>d.getElementById('form').dispatchEvent(new w.Event('submit',{cancelable:true}));submit();await new Promise(r=>setTimeout(r,20));assert.ok(d.getElementById('result').textContent.includes('Не удалось'));assert.equal(editMode.hidden,true,'a submitted request with an uncertain outcome cannot be edited');submit();await new Promise(r=>setTimeout(r,30));
 assert.equal(cartCount.hidden,true);
 assert.equal(d.getElementById('checkoutTitle').textContent,'Оплата заказа');
 assert.equal(d.getElementById('paymentConfirmedMark').hidden,true);
 assert.match(d.getElementById('receiptHint').textContent,method==='cash'?/Назовите сотруднику ваш номер заказа/:/после подтверждения оплаты/);
 assert.equal(created,2);assert.equal(calls[0].requestKey,calls[1].requestKey);assert.equal(calls[0].paymentMethod,method);assert.equal(d.getElementById('success').hidden,false);assert.equal(d.getElementById('guestPayment').hidden,method!=='qr');assert.ok(d.getElementById('paymentState').textContent.includes(method==='qr'?'QR':'наличными'));
 const receiptLines=d.getElementById('receiptDetails');
 assert.equal(receiptLines.hidden,false);
 assert.match(receiptLines.textContent,/Шурпа2 × 45\D?000.*90\D?000/);
 assert.equal(d.getElementById('receiptCash').hidden,true);
 if(method==='qr'){
  const detailsToggle=d.getElementById('qrDetailsToggle'),receipt=d.getElementById('success');
  assert.equal(detailsToggle.hidden,false,'QR payment has a compact order details control');
  assert.equal(detailsToggle.getAttribute('aria-expanded'),'false');
  assert.equal(receipt.hasAttribute('data-qr-details'),false,'payment opens on the compact view');
  detailsToggle.click();
  assert.equal(detailsToggle.getAttribute('aria-expanded'),'true');
  assert.equal(receipt.hasAttribute('data-qr-details'),true);
  assert.match(receiptLines.textContent,/Шурпа/,'original order lines are retained');
  detailsToggle.click();
  assert.equal(detailsToggle.getAttribute('aria-expanded'),'false');
  assert.equal(receipt.hasAttribute('data-qr-details'),false);
  assert.equal(d.getElementById('guestPayment').hidden,false,'returning to payment keeps bank and QR');
  assert.equal(d.getElementById('attachGuestTransferProof').hidden,false,'receipt attachment stays available');
  const bank=d.getElementById('paymentBank');
  const qr=d.getElementById('guestPaymentQr');
  const appLink=d.getElementById('openBank');
  const launches=[];
  appLink.addEventListener('click',event=>{
   event.preventDefault();
   launches.push(new URL(appLink.href));
  });
  assert.equal(bank.value,'vcb');
  assert.equal(qr.hidden,false);
  assert.equal(appLink.hidden,true);
  assert.ok(d.getElementById('paymentQr').src.startsWith('data:image/png'));
  assert.doesNotMatch(d.getElementById('guestPayment').textContent,/Можно оплатить переводом по реквизитам выше/);
  const appIds=['mb','bidv','acb','ocb','icb'];
  assert.deepEqual(Array.from(bank.options,option=>option.value),['vcb',...appIds]);
  for(const app of appIds){
   bank.value=app;
   bank.dispatchEvent(new w.Event('change'));
   assert.equal(qr.hidden,true);
   assert.equal(appLink.hidden,false);
   const url=launches.at(-1);
   assert.equal(url.origin+url.pathname,'https://dl.vietqr.io/pay');
   assert.equal(url.searchParams.get('app'),app);
   assert.equal(url.searchParams.get('am'),'90000');
   assert.equal(url.searchParams.get('ba'),'1062679069@vcb');
   assert.equal(url.searchParams.get('tn'),'UMMA 98765');
  }
  w.ummaMenuI18n.setLanguage('en');
  assert.equal(launches.length,appIds.length);
  assert.equal(qr.hidden,true);
  w.ummaMenuI18n.setLanguage('ru');
  bank.value='vcb';
  bank.dispatchEvent(new w.Event('change'));
  assert.equal(qr.hidden,false);
  assert.equal(appLink.hidden,true);
  assert.equal(launches.length,appIds.length);
  assert.equal(d.getElementById('attachGuestTransferProof').hidden,false);
 }
 for(const code of Object.keys(w.ummaMenuI18n.languages)){w.ummaMenuI18n.setLanguage(code);for(const key of ['Язык','На главный экран','Способ оплаты','Наличные','По QR-коду','Ваш банк','Открыть банк','Сохранить QR','Ожидаем оплату по QR','Получено наличными','Сдача','Стоимость блюд','Стоимость доставки','Скидка'])if(code!=='ru')assert.ok(!/[А-Яа-яЁё]/.test(w.ummaMenuI18n.t(key)),code+': '+key);}
 w.ummaMenuI18n.setLanguage('ru');paid=true;d.dispatchEvent(new w.Event('visibilitychange'));await new Promise(r=>setTimeout(r,20));assert.equal(d.getElementById('paymentState').textContent,'Оплачено');assert.equal(d.getElementById('guestPayment').hidden,true);assert.equal(d.getElementById('orderState').textContent,'Заказ готов');assert.equal(calls.filter(x=>/paid|confirm/.test(x.action)).length,0);assert.ok(JSON.parse(w.sessionStorage.getItem('umma-menu-receipt')).requestKey);
 assert.equal(d.getElementById('checkoutTitle').textContent,'Ваш заказ');
 assert.equal(d.getElementById('paymentConfirmedMark').hidden,false);
 assert.equal(d.getElementById('receiptCash').hidden,method!=='cash');
 if(method==='cash'){
  assert.match(d.getElementById('receiptTendered').textContent,/100\D?000/);
  assert.match(d.getElementById('receiptChange').textContent,/10\D?000/);
  assert.equal(JSON.parse(w.localStorage.getItem('umma-menu-receipt')).cashReceipt.changeVnd,10000);
 }
 terminal=method==='cash'?'completed':'cancelled';
 assert.equal(receiptButton.classList.contains('has-active-orders'),true);
 assert.equal(receiptButton.textContent,'Заказы');
 d.getElementById('newOrder').click();
 receiptButton.click();
 assert.equal(d.getElementById('activeOrdersList').hidden,false);
 assert.match(d.getElementById('activeOrdersList').textContent,/Заказ готов/);
 d.querySelector('#activeOrdersList button').click();
 assert.equal(d.getElementById('checkout').open,true);
 assert.match(d.getElementById('successNumber').textContent,/98765/);
 d.dispatchEvent(new w.Event('visibilitychange'));
 await new Promise(r=>setTimeout(r,20));
 assert.equal(receiptButton.classList.contains('has-active-orders'),false);
 assert.equal(receiptButton.textContent,'Заказы');
 assert.equal(JSON.parse(w.localStorage.getItem('umma-menu-receipts'))[0].status,terminal);
 assert.equal(d.getElementById('cafeReviewPrompt').hidden,true,'an order placed during this visit does not immediately trigger a review');
 w.dispatchEvent(new w.PageTransitionEvent('pageshow',{persisted:true}));
 assert.equal(d.getElementById('cafeReviewPrompt').hidden,method!=='cash','the invitation is shown on return only for the received order');
 d.getElementById('newOrder').click();
 receiptButton.click();
 assert.equal(d.getElementById('orderHistoryList').hidden,false);
 d.getElementById('showActiveOrders').click();
 assert.equal(d.getElementById('activeOrdersList').hidden,false);
 d.getElementById('showOrderHistory').click();
 assert.match(d.getElementById('orderHistoryList').textContent,method==='cash'?/Заказ выдан/:/Заказ отменён/);
 d.querySelector('#orderHistoryList button').click();
 assert.equal(d.getElementById('success').hidden,false);
 assert.equal(d.getElementById('guestPayment').hidden,true);
 assert.match(d.getElementById('receiptDetails').textContent,/Шурпа/);
 d.getElementById('newOrder').click();
 w.eval(`saveReceipt({id:'active-1',orderNumber:101,status:'ready',totalVnd:90000});
 saveReceipt({id:'active-2',orderNumber:102,status:'pending',totalVnd:120000});
 renderReceiptLinks();`);
 receiptButton.click();
 assert.equal(d.getElementById('customerOrders').open,true);
 assert.equal(receiptButton.getAttribute('aria-expanded'),'true');
 assert.equal(d.getElementById('cafePage').inert,true);
 cartButton.click();
 assert.equal(d.getElementById('customerOrders').open,false);
 assert.equal(receiptButton.getAttribute('aria-expanded'),'false');
 assert.equal(d.getElementById('checkout').open,true);
 assert.equal(cartButton.getAttribute('aria-expanded'),'true');
 const menuButton=d.querySelector('.dock-menu');
 menuButton.click();
 assert.equal(d.getElementById('checkout').open,false);
 assert.equal(menuButton.getAttribute('aria-current'),'page');
 assert.equal(d.getElementById('cafePage').inert,false);
 receiptButton.click();
 const activeOrders=d.querySelectorAll('#activeOrdersList button');
 assert.equal(activeOrders.length,2);
 assert.match(activeOrders[0].textContent,/102/);
 activeOrders[1].click();
 assert.equal(d.getElementById('customerOrders').open,false);
 assert.match(d.getElementById('successNumber').textContent,/101/);
 d.getElementById('newOrder').click();
 dom.window.close();
}
console.log('PASS public guest cash/QR: retry key, method, bank/amount/reference, local QR, 12-language labels, live preparation/payment status and receipt recovery.');
for (const scenario of ['readyEarly', 'readyLater', 'noBrowserPrompt', 'promptFails', 'iphone', 'ipad', 'standalone', 'remembered']) {
 const dom = new JSDOM(html, {url: 'https://example.com/menu/?point=counter', runScripts: 'outside-only'});
 const w = dom.window, d = w.document;
 const installedKey = 'umma:menu:installed';
 Object.defineProperty(w.navigator, 'standalone', {value: scenario === 'standalone'});
 if (scenario === 'iphone') Object.defineProperty(w.navigator, 'userAgent', {value: 'iPhone Safari'});
 if (scenario === 'ipad') {
  Object.defineProperty(w.navigator, 'platform', {value: 'MacIntel'});
  Object.defineProperty(w.navigator, 'maxTouchPoints', {value: 5});
 }
 if (scenario === 'remembered') w.localStorage.setItem(installedKey, '1');

 const install = d.getElementById('installApp');
 const help = d.getElementById('installHelp');
 const isHidden = () => d.documentElement.classList.contains('menu-app-installed');
 assert.ok(install.closest('.menu-install').previousElementSibling.contains(d.getElementById('shareMenu')));
 assert.equal(install.hidden, false, 'the first QR visit renders the button without a browser offer');
 w.eval(read('js/cafe/menu-install.js'));

 let prompts = 0, finishPrompt;
 function browserOffer() {
  const event = new w.Event('beforeinstallprompt', {cancelable: true});
  event.prompt = () => {
   prompts++;
   if (scenario === 'promptFails') throw new Error('The browser withdrew the offer');
  };
  event.userChoice = new Promise(resolve => { finishPrompt = resolve; });
  w.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
 }
 if (scenario === 'readyEarly') browserOffer();
 await new Promise(resolve => d.addEventListener('DOMContentLoaded', resolve, {once: true}));
 if (scenario === 'standalone' || scenario === 'remembered') {
  assert.equal(isHidden(), true);
  if (scenario === 'remembered') {
   browserOffer();
   assert.equal(isHidden(), false, 'a fresh offer allows reinstalling');
   assert.equal(w.localStorage.getItem(installedKey), null);
  }
 } else {
  assert.equal(isHidden(), false);
  assert.equal(help.hidden, true);
  if (scenario === 'readyLater' || scenario === 'promptFails') browserOffer();
  install.click();
  if (scenario === 'readyEarly' || scenario === 'readyLater') {
   assert.equal(prompts, 1, 'open the native prompt within the same tap');
   assert.equal(install.disabled, true);
   install.click();
   assert.equal(prompts, 1);
   if (scenario === 'readyEarly') {
    w.dispatchEvent(new w.Event('appinstalled'));
    finishPrompt({outcome: 'accepted'});
    assert.equal(isHidden(), true);
    assert.equal(w.localStorage.getItem(installedKey), '1');
   } else {
    finishPrompt({outcome: 'dismissed'});
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(isHidden(), false, 'dismissing the system dialog keeps the button');
    assert.equal(w.localStorage.getItem(installedKey), null);
    install.click();
    assert.equal(help.hidden, false, 'a spent offer falls back to browser instructions');
    assert.equal(prompts, 1);
   }
  } else {
   assert.equal(help.hidden, false);
   const ios = scenario === 'iphone' || scenario === 'ipad';
   assert.equal(d.getElementById('installHelpIOS').hidden, !ios);
   assert.equal(d.getElementById('installHelpBrowser').hidden, ios);
   assert.equal(install.getAttribute('aria-expanded'), 'true');
   install.click();
   assert.equal(help.hidden, true);
   assert.equal(isHidden(), false);
  }
 }
 dom.window.close();
}
console.log('PASS menu installation: QR first visit, iPhone and iPad help, native offers, dismissal, browser fallback and installed state.');

{
 const dom=new JSDOM(html,{url:'https://example.com/menu/',runScripts:'outside-only'});
 const w=dom.window,d=w.document,$=id=>d.getElementById(id);
 w.HTMLDialogElement.prototype.show=w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 w.eval(read('js/cafe/public-menu-i18n.js'));
 let hints=[],center,fail=false,geolocationCalls=0;
 const map={setView(point){center=Array.from(point);return this;},invalidateSize(){}};
 w.ummaPublicDelivery={loadMapLibrary:async()=>{if(fail)throw Error('map offline');}};
 w.UmmaMaps={basemap(){}};
 w.L={map:()=>map,layerGroup:()=>({addTo(){return this;},clearLayers(){hints=[];}}),
  icon:options=>options,
  marker:(point,{title,alt,icon})=>({bindTooltip(){return this;},on(_,callback){hints.push({title,alt,icon,callback});return this;},addTo(){}}),
  latLng:latitude=>({distanceTo:point=>Math.abs(point[0]-latitude)})};
 Object.defineProperty(w.navigator,'geolocation',{value:{getCurrentPosition(success){
  geolocationCalls++;success({coords:{latitude:13,longitude:109}});
 }}});
 w.ummaCafeNavigation={open:id=>$($(id).getAttribute('aria-controls')).show()};
 w.eval(read('js/cafe/public-menu-nearby.js'));
 const point=()=>new URL($('nearbyCafeRoute').href).searchParams.get('destination');
 assert.equal(point(),'12.2814294,109.2020884');
 fail=true;
 $('nearbyCafeButton').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal($('nearbyCafeMap').hidden,true);
 assert.equal(point(),'12.2814294,109.2020884');
 $('closeNearbyCafe').click();
 fail=false;
 $('nearbyCafeButton').click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal($('nearbyCafeMap').hidden,false);
 assert.deepEqual(center,[12.2814294,109.2020884]);
 assert.equal(hints[0].icon.iconUrl,'logo/assets/umma-icon-192.png');
 assert.deepEqual(Array.from(hints[0].icon.iconSize),[40,40]);
 assert.deepEqual(Array.from(hints[0].icon.iconAnchor),[20,20]);
 assert.equal(hints[0].alt,'Halal UMMA Nha Trang');
 assert.equal($('findNearestCafe').hidden,true);
 assert.equal(geolocationCalls,0);
 w.ummaNearbyCafe.setLocations([
  {id:'north',name:'North UMMA',address:'North cafe',latitude:13,longitude:109},
  {id:'south',name:'South UMMA',address:'South cafe',latitude:12,longitude:109}
 ],'south');
 assert.equal(point(),'12,109');
 assert.equal($('findNearestCafe').hidden,false);
 $('findNearestCafe').click();
 assert.equal(point(),'13,109');
 assert.equal($('nearbyCafeName').textContent,'North UMMA');
 hints.find(marker=>marker.title==='South UMMA').callback();
 assert.equal(point(),'12,109');
 assert.equal(geolocationCalls,1);
 dom.window.close();
}
console.log('PASS nearby cafes: offline directions, cafe marker, primary cafe, explicit geolocation and nearest cafe selection.');
{
 const dom=new JSDOM(html,{url:'https://example.com/menu/',runScripts:'outside-only'});
 const w=dom.window,$=id=>w.document.getElementById(id);
 const copied=[];
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>copied.push(text)}});
 w.fetch=async()=>new Response(JSON.stringify({ok:true,proofs:[]}));
 w.eval(read('js/cafe/public-menu-i18n.js'));
 w.ummaMenuI18n.setLanguage('ru');
 w.eval(read('js/cafe/public-menu-extras.js'));
 const ctx={t:w.ummaMenuI18n.t,money:String,API:'/api/',activeReceipts:()=>[]};
 const kaspi={id:'kaspi-order',requestKey:'kaspi-test-key',status:'pending',paymentStatus:'pending',
  paymentMethod:'bank_transfer',totalVnd:150000,
  payment:{currency:'KZT',amount:2850,bankName:'Kaspi',recipient:'Test recipient',account:'+77000000000'}};
 w.ummaGuestExtras.receipt(kaspi,ctx);
 assert.equal($('numberTransfer').hidden,false);
 assert.equal($('guestForeignPayment').hidden,true);
 assert.equal($('transferBank').textContent,'Kaspi');
 assert.match($('transferAmount').textContent,/₸/);
 assert.equal($('transferNumber').textContent,kaspi.payment.account);
 assert.equal($('rubleBankLinks').hidden,true);
 assert.equal($('transferRateRow').hidden,true);
 assert.equal($('guestTransferProof').hidden,false);
 assert.equal($('copyTransferNumber').hidden,false);
 await $('copyTransferNumber').onclick();
 assert.deepEqual(copied,[kaspi.payment.account]);
 assert.equal($('transferCopyStatus').textContent,'Номер скопирован');

 const sber={...kaspi,id:'sber-order',payment:{currency:'RUB',kopecks:47618,rate:315,
  bankName:'Сбер',recipient:'Test recipient',phone:'+79000000000'}};
 w.ummaGuestExtras.receipt(sber,ctx);
 assert.equal($('transferCopyStatus').textContent,'');
 assert.equal($('rubleBankLinks').hidden,false);
 assert.equal($('transferRateRow').hidden,false);
 await $('copyTransferNumber').onclick();
 assert.deepEqual(copied,[kaspi.payment.account,sber.payment.phone]);
 const bankLinks=$('rubleBankLinks').querySelectorAll('a');
 assert.deepEqual(Array.from(bankLinks,link=>link.textContent),['Сбер','Т-Банк','Альфа-Банк','ВТБ']);
 $('rubleBankLinks').onclick({target:bankLinks[0]});
 assert.equal(copied.at(-1),sber.payment.phone);

 const usdt={...kaspi,id:'usdt-order',payment:{currency:'USDT',amount:5.123456,bankName:'USDT',
  network:'TRC20',account:'TTestWalletUpperAndLowerCase12345'}};
 w.ummaGuestExtras.receipt(usdt,ctx);
 assert.equal($('numberTransfer').hidden,false);
 assert.equal($('guestForeignPayment').hidden,true);
 assert.equal($('transferBankRow').hidden,true);
 assert.equal($('transferRateRow').hidden,true);
 assert.equal($('transferNetworkRow').hidden,false);
 assert.equal($('transferNetwork').textContent,'TRC20');
 assert.match($('transferAmount').textContent,/5,123456 USDT/);
 assert.equal($('transferNumber').textContent,usdt.payment.account);
 assert.equal($('copyTransferNumber').textContent,'Скопировать адрес');
 assert.equal($('rubleBankLinks').hidden,true);
 assert.equal($('guestTransferProof').hidden,false);
 await $('copyTransferNumber').onclick();
 assert.equal(copied.at(-1),usdt.payment.account);
 assert.equal($('transferCopyStatus').textContent,'Адрес скопирован');
 w.ummaGuestExtras.receipt(kaspi,ctx);
 assert.equal($('transferNetworkRow').hidden,true);
 assert.equal($('copyTransferNumber').textContent,'Скопировать только номер');

 w.ummaGuestExtras.receipt({...usdt,paymentStatus:'paid'},ctx);
 assert.equal($('numberTransfer').hidden,true);
 assert.equal($('guestTransferProof').hidden,true);
 dom.window.close();
}
console.log('PASS Kaspi, RUB bank shortcuts and USDT payment receipts: shared layout, exact number copying, proof attachment, and paid-state cleanup.');
const {stripTypeScriptTypes}=await import('node:module');
const vm=await import('node:vm');
{
 const now=Date.parse('2026-11-22T04:20:00Z');
 const html=(stamp)=>'<span jsname="Pdsbrc"><span>1,095.08</span></span>'
  +'<h1 class="gO24Ff">United States Dollar / Vietnamese dong</h1>'
  +'<span jsname="Pdsbrc" class=""><span>25,801.5244</span></span>'
  +'<div>'+stamp+'</div>';
 for(const fresh of [true,false]){
  const requests=[];
  const rates=vm.runInNewContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/ruble-rate.ts')
   .replace(/^export /gm,''))+';({googleCashQuote})',{
   Date:class extends Date{static now(){return now;}},
   AbortSignal,
   fetch:async url=>{
    requests.push(url);
    const stamp=fresh&&url.includes('/beta/')?'Nov 22, 4:15:00\u202fAM UTC':'Nov 20, 10:00:00\u202fPM UTC';
    return new Response(html(stamp));
   },
  });
  const quote=await rates.googleCashQuote('USD');
  if(fresh){
   assert.equal(quote.currency,'USD');
   assert.equal(quote.vndPerUnit,25801.5244);
   assert.equal(quote.quotedAt,'2026-11-22T04:15:00.000Z');
   assert.equal(await rates.googleCashQuote('USD').then(value=>value.vndPerUnit),25801.5244);
  }else assert.equal(quote,null);
  assert.deepEqual(requests,[
   'https://www.google.com/finance/quote/USD-VND?hl=en',
   'https://www.google.com/finance/beta/quote/USD-VND?hl=en',
  ]);
 }
}
console.log('PASS USD cash rate: Google Finance fallback, cache reuse and stale quote rejection.');
// Exercise the deployed handler code: guest capabilities, server totals and payment scope.
const {webcrypto}=await import('node:crypto');
let handler,rpcCalls=[],allowStatus=true,receiptReads=0,storedMethod='qr',storedStatus='pending',storedDelivery={};
const receiptQuery={
 select(){return this;},
 eq(field,value){if(field==='id')assert.equal(value,order.id);return this;},
 order(){return this;},limit(){return this;},
 async maybeSingle(){return {data:{
  subtotal_vnd:90000,delivery_fee_vnd:0,discount_vnd:0,total_vnd:90000,payment_method:storedMethod,payment_status:storedStatus,status:'pending',...storedDelivery,
  cafe_order_items:[{product_name_ru:item.name_ru,product_name_en:item.name_en,quantity:2,unit_price_vnd:45000,line_total_vnd:90000}],
  cafe_payment_receipts:[{tendered_amount_vnd:90000,change_given_vnd:0,internal_note:'private'}],
 }};},
};
const order={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orderNumber:10,totalVnd:90000,paymentMethod:'qr',paymentStatus:'pending',status:'pending'};
const db={from(table){assert.equal(table,'cafe_orders');receiptReads++;return receiptQuery;},rpc:async(name,args)=>{rpcCalls.push({name,args});return name==='cafe_guest_order_status'?allowStatus?{data:{ok:true,order:{...order,location_id:'e22788bd-4734-4b3a-911e-ba103d52617a',payment_method:'qr',payment_status:'pending',currency:'VND'}}}:{error:{message:'denied'}}:{data:{ok:true,order:{...order,paymentMethod:args.p_payment_method}}};}};
vm.runInNewContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/index.ts').replace(/^import .*;\n/gm,'')),{Deno:{serve:fn=>handler=fn,env:{get:()=> 'synthetic-test'}},createClient:()=>db,paymentFor,crypto:webcrypto,TextEncoder,URL,Response,console});
const payload={action:'create',requestKey:'12345678-1234-4123-8123-123456789abc',locationId:'e22788bd-4734-4b3a-911e-ba103d52617a',items:[{productId:product.id,quantity:1}],paymentMethod:'qr',amount:1,account:'wrong',paymentStatus:'paid'};
const req=b=>handler(new Request('https://qa.invalid',{method:'POST',body:JSON.stringify(b)}));
let response=await req(payload),body=await response.json();assert.equal(response.status,201);assert.equal(body.payment.amount,90000);assert.equal(body.payment.account,'1062679069');assert.equal(body.order.paymentStatus,'pending');assert.equal(body.order.cashReceipt,null);assert.deepEqual(body.order.items,[item]);assert.equal(rpcCalls[0].name,'submit_cafe_guest_order_v3');assert.equal(rpcCalls[0].args.p_payment_method,'qr');
response=await req({...payload,paymentMethod:'card'});assert.equal(response.status,400);assert.equal(rpcCalls.length,1);
storedMethod='cash';response=await req({...payload,paymentMethod:'cash'});body=await response.json();assert.equal(body.payment,null);
storedMethod='qr';response=await req({action:'status',requestKey:payload.requestKey,orderId:order.id});body=await response.json();assert.equal(response.status,200);assert.equal(body.payment.amount,90000);assert.equal(body.order.location_id,undefined);
storedMethod='cash';storedStatus='paid';
response=await req({action:'status',requestKey:payload.requestKey,orderId:order.id});
body=await response.json();assert.deepEqual(body.order.cashReceipt,{tenderedVnd:90000,changeVnd:0});assert.equal(body.payment,null);
storedMethod='qr';storedStatus='pending';
for(const [fields,wanted] of [
 [{order_type:'delivery',dispatch_mode:'nearest'},'inhouse'],
 [{order_type:'delivery',dispatch_mode:'broadcast'},'inhouse'],
 [{order_type:'delivery',dispatch_mode:'manual',courier_telegram_id:123},'inhouse'],
 [{order_type:'delivery',dispatch_mode:'manual',grab_delivery:{stage:'assigned'}},null],
 [{order_type:'delivery',dispatch_mode:'manual',green_sm_stage:'booked'},null],
 [{order_type:'delivery',dispatch_mode:'manual',requires_prepayment:true},null],
 [{order_type:'delivery',dispatch_mode:'manual'},null],
 [{order_type:'pickup',dispatch_mode:'nearest'},null],
]){
 storedDelivery=fields;response=await req({action:'status',requestKey:payload.requestKey,orderId:order.id});body=await response.json();
 assert.equal(body.order.dispatchMode,wanted);assert.equal(body.order.courier_telegram_id,undefined);
}
console.log('PASS receipt provider classification: only UMMA courier chat is enabled; Grab, Green and unknown manual remain isolated');
const readsBeforeDenial=receiptReads;
allowStatus=false;response=await req({action:'status',requestKey:payload.requestKey,orderId:order.id});assert.equal(response.status,404);assert.equal(receiptReads,readsBeforeDenial);assert.equal((await response.json()).payment,undefined);
console.log('PASS guest endpoint: server-only amount/account/status, cash compatibility, bank method validation, receipt capability and private-field omission.');
