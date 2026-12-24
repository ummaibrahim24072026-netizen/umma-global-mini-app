import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {stripTypeScriptTypes} from 'node:module';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import {paymentFor} from '../supabase/functions/cafe-my-orders/payment.ts';
const read=p=>readFileSync(p,'utf8');
const html=read('menu/index.html').replace(
 /<script src="(js\/(?:cafe\/(?:public-menu-delivery|delivery-phone)\.js\?v=\d+|vendor\/libphonenumber-[\d.]+\.min\.js))"><\/script>/g,
 (_,source)=>'<script>'+read(source.split('?')[0])+'</script>');

const product={id:'def936dc-6c57-4b06-ac32-cdf6a736c238',sku:'UMMA-CAFE-SHURPA',name_ru:'Шурпа',price_vnd:90000};
const cafe={id:'e22788bd-4734-4b3a-911e-ba103d52617a',latitude:12.28,longitude:109.20,delivery_zone:[[12.2,109.1],[12.3,109.1],[12.3,109.3],[12.2,109.3]]};
const tick=()=>new Promise(r=>setTimeout(r,25));
{
 const method='qr';
 const mapActions=[];
 const payment=paymentFor({id:'a',order_number:321,total_vnd:116450,location_id:cafe.id,payment_method:'qr',payment_status:'pending',status:'pending',currency:'VND'});
 let calls=[],greenCalls=[],greenState='pending',grabCod=false,lost=true,gps,receipt,deliveryState='waiting_courier';
 const dom=new JSDOM(html,{url:'https://example.com/umma-global-mini-app/menu/',runScripts:'dangerously',pretendToBeVisual:true,beforeParse(w){
  w.localStorage.setItem('umma-menu-language','ru');w.AbortSignal=AbortSignal;
  w.HTMLDialogElement.prototype.show=w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};
  w.HTMLCanvasElement.prototype.getContext=()=>({fillRect(){},set fillStyle(v){}});w.HTMLCanvasElement.prototype.toDataURL=()=> 'data:image/png;base64,AA==';
  w.eval(read('js/cafe/public-menu-i18n.js'));w.eval(read('js/vendor/qrcode-generator.js'));w.eval(read('js/maps/delivery-zone.js'));w.eval(read('js/cafe/public-menu-extras.js'));
  w.L={map:()=>({setView(center,zoom,options){mapActions.push({center:[...center],zoom,options});return this;},fitBounds(){},on(){},invalidateSize(options){mapActions.push({invalidate:true,options});}}),polygon:()=>({addTo(){}}),marker:()=>({addTo(){return this;},setLatLng(){},remove(){}})};w.UmmaMaps={basemap(map,element,callback,options){assert.equal(options.blueWater,true);callback('Включена запасная карта.');}};
  Object.defineProperty(w.navigator,'geolocation',{value:{getCurrentPosition(fn){gps=fn;}}});
  w.fetch=async(url,o)=>{
   if(url.includes('photon.komoot.io/reverse'))return new Response(JSON.stringify({features:[{properties:{housenumber:'26',street:'Phạm Ngọc Thạch',city:'Nha Trang',country:'Vietnam'}}]}));
   if(url.includes('paymentOptions'))return new Response(JSON.stringify({ok:true,sber:true,kaspi:true,usdtRate:null,grabCod}));
   if(url.includes('paymentQuote=sber'))return new Response(JSON.stringify({ok:true,currency:'RUB',vndPerUnit:300}));
   if(url.endsWith('umma-guest-delivery'))return new Response(JSON.stringify({ok:true,state:deliveryState}));
   if(url.endsWith('cafe-green-quote')){const b=JSON.parse(o.body);greenCalls.push(b);return new Response(JSON.stringify({ok:true,quoteStatus:greenState,deliveryFeeVnd:greenState==='confirmed'?26450:null,expiresAt:new Date(Date.now()+600000).toISOString()}));}
   if(!o?.body)return new Response(JSON.stringify({ok:true,products:[product],locations:[cafe]}));const b=JSON.parse(o.body);calls.push(b);if(b.action==='status')return new Response(JSON.stringify({ok:true,order:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',status:'pending',paymentStatus:'pending',orderType:'delivery',dispatchMode:'inhouse'},payment}));if(lost){lost=false;throw Error('response lost');}return new Response(JSON.stringify({ok:true,order:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orderNumber:321,totalVnd:116450,subtotalVnd:90000,deliveryFeeVnd:26450,status:'pending',paymentMethod:b.paymentMethod,paymentStatus:'pending',dispatchMode:'inhouse'},trackingToken:'a'.repeat(64),payment:b.paymentMethod==='cash'?null:payment}));};
 }});
 const w=dom.window,d=w.document;await tick();
 w.eval(read('js/cafe/public-menu-profile-name.js'));
 const profilePhone=d.getElementById('profileDeliveryPhone');
 const deliveryPhone=d.getElementById('deliveryPhone');
 const setPhone=(field,value)=>{field.value=value;field.dispatchEvent(new w.Event('input'));};
 const country=d.getElementById('deliveryPhoneCountry');
  const profileCountry=d.getElementById('profilePhoneCountry');
  assert.ok(profileCountry.options.length>200,'profile country picker is populated');
  assert.equal(profileCountry.value,'VN');
 assert.equal(country.value,'VN');
 country.value='US';
 deliveryPhone.value='202 555 0123';
 assert.equal(deliveryPhone.deliveryPhone(),'+12025550123');
 deliveryPhone.value='+7 912 345 67 89';
 assert.equal(deliveryPhone.deliveryPhone(),'+79123456789');
 deliveryPhone.value='';
 country.value='VN';
 const profileStorageKey='umma-menu-profile-delivery-phone';
 assert.equal(profilePhone.required,false);
 assert.equal(profilePhone.value,'');
 profileCountry.value='US';profileCountry.dispatchEvent(new w.Event('change'));
 setPhone(profilePhone,'2025550123');profilePhone.form.requestSubmit();
 assert.equal(w.localStorage.getItem(profileStorageKey),'+12025550123');
 assert.equal(profilePhone.value,'2025550123');
 setPhone(profilePhone,'+84 901 234 567');
 assert.equal(profileCountry.value,'VN');assert.equal(profilePhone.value,'901234567');
 profilePhone.form.requestSubmit();
 assert.equal(w.localStorage.getItem(profileStorageKey),'+84901234567');
 setPhone(profilePhone,'123');profilePhone.form.requestSubmit();
 assert.equal(w.localStorage.getItem(profileStorageKey),'+84901234567','invalid number does not overwrite saved profile');
 setPhone(profilePhone,'901234567');
 assert.equal(deliveryPhone.value,'','pickup does not prefill the delivery field');
 assert.equal(calls.length,0,'saving a profile phone does not send it to the server');
 d.querySelector('[data-change="1"]').click();
 d.getElementById('openCart').click();
 d.getElementById('continueCheckout').click();
 await tick();
 assert.deepEqual([...d.querySelectorAll('[name=paymentMethod]')].map(input=>input.value),['cash','usd','eur','qr','kaspi','sber','usdt']);
 assert.equal(d.querySelector('[value=usdt]').disabled,true);
 assert.equal(d.querySelector('[value=kaspi]').disabled,false);
 d.querySelector('[name=checkoutOrderMode][value=dine_in]').click();
 assert.equal(d.getElementById('orderType').value,'dine_in');
 assert.equal(d.getElementById('deliveryFields').hidden,true);
 d.getElementById('backToCart').click();
 assert.equal(d.getElementById('cartCount').textContent,'1');
 assert.equal(d.getElementById('cartStep').hidden,false);
 d.getElementById('continueCheckout').click();
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 assert.equal(gps,undefined,'never prompts for GPS silently');assert.equal(d.getElementById('deliveryFields').hidden,false);
 assert.equal(deliveryPhone.value,'901234567');assert.equal(country.value,'VN');
  assert.equal(deliveryPhone.deliveryPhone(),'+84901234567');
  setPhone(deliveryPhone,'+7 912 345 67 89');assert.equal(country.value,'RU');assert.equal(deliveryPhone.value,'9123456789');assert.equal(deliveryPhone.deliveryPhone(),'+79123456789');
  country.value='VN';country.dispatchEvent(new w.Event('change'));
 setPhone(deliveryPhone,'');
 d.querySelector('[name=checkoutOrderMode][value=pickup]').click();
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 assert.equal(deliveryPhone.value,'','switching fulfillment does not undo a manual edit');

 d.getElementById('deliveryMapOpen').click();await tick();assert.equal(d.getElementById('deliveryMap').hidden,false);assert.doesNotMatch(d.getElementById('deliveryPointState').textContent,/недоступна/,'raster fallback stays usable');
 d.getElementById('deliveryAddress').value='Scenia Bay apartment 123';setPhone(deliveryPhone,'0901234567');
 assert.equal(d.getElementById('cashPaymentChoice').hidden,false,'future COD stays visible');
 assert.equal(d.querySelector('[name=paymentMethod][value=cash]').disabled,true,'COD unavailable until corporate service enabled');
 assert.equal(d.querySelector('[name=paymentMethod]:checked'),null,'delivery requires an explicit payment choice');
 for(const method of ['usd','eur','usdt'])assert.equal(d.querySelector('[name=paymentMethod][value='+method+']').closest('label').hidden,true);
 assert.equal(d.getElementById('checkoutNext').disabled,true);
 assert.equal(d.getElementById('submit').disabled,true,'payment is disabled before a delivery point is selected');
 assert.deepEqual([...d.querySelectorAll('[name=paymentMethod]')].filter(i=>!i.closest('label').hidden).map(i=>i.value),['qr','cash','sber','kaspi']);
 assert.equal(d.getElementById('deliveryCashAmount'),null,'the Grab fare does not promise change');
 assert.equal(d.getElementById('checkoutSubtotalRow').hidden,false);
 assert.equal(d.getElementById('checkoutDeliveryHint'),null);
 assert.equal(d.getElementById('checkoutPayment').hidden,true);
 assert.equal(d.getElementById('checkoutFxRow').hidden,true,'no foreign payment amount before quote');
 const vnd=text=>Number(text.replace(/[^0-9]/g,''));
 assert.equal(vnd(d.getElementById('checkoutSubtotal').textContent),90000);
 assert.equal(d.getElementById('checkoutDeliveryFee').textContent,'Рассчитывается…');
 assert.equal(d.getElementById('checkoutTotal').textContent,'—');
 d.querySelector('[data-change="1"]').click();
 assert.equal(vnd(d.getElementById('checkoutSubtotal').textContent),180000);
 assert.equal(d.getElementById('checkoutDeliveryFee').textContent,'Рассчитывается…');
 assert.equal(d.getElementById('checkoutTotal').textContent,'—');
 assert.equal(d.getElementById('checkoutFxRow').hidden,true);
 d.querySelector('[data-change="-1"]').click();
 d.querySelector('[name=paymentMethod][value=qr]').click();
 const submit=()=>d.getElementById('form').dispatchEvent(new w.Event('submit',{cancelable:true}));submit();await tick();assert.equal(calls.length,0,'point required');
 d.getElementById('deliveryLocate').click();gps({coords:{latitude:21,longitude:105}});submit();await tick();assert.equal(calls.length,0,'outside zone blocked');
 const scroller=d.querySelector('.checkout-form-scroll'),mapCanvas=d.getElementById('deliveryMap');
 Object.defineProperties(scroller,{clientHeight:{value:300,configurable:true},scrollHeight:{value:1300}});
 scroller.getBoundingClientRect=()=>({top:120,bottom:420,height:300});
 mapCanvas.getBoundingClientRect=()=>({top:320-scroller.scrollTop,bottom:640-scroller.scrollTop,height:320});
 d.getElementById('deliveryAddress').value='';d.getElementById('deliveryLocate').click();gps({coords:{latitude:12.28,longitude:109.20}});
 assert.equal(scroller.scrollTop,0,'GPS must not scroll the compact checkout');
 assert.deepEqual(mapActions.at(-1).center,[12.28,109.2]);
 assert.equal(mapActions.at(-1).zoom,17);
 assert.equal(mapActions.at(-1).options.animate,false);
 assert.equal(mapActions.at(-2).options.pan,false);
 assert.equal(d.getElementById('checkout').scrollTop,0,'only the fields scroll');
 assert.equal(d.getElementById('deliveryAddress').value,'12.280000, 109.200000');
 // A short checkout can scroll the whole form, including the payment footer.
 const form=d.getElementById('form');
 Object.defineProperties(scroller,{clientHeight:{value:1300}});
 Object.defineProperty(form,'clientHeight',{value:210});
 form.getBoundingClientRect=()=>({top:100,bottom:310,height:210});
 mapCanvas.getBoundingClientRect=()=>({top:300-form.scrollTop,bottom:620-form.scrollTop,height:320});
 d.getElementById('deliveryLocate').click();gps({coords:{latitude:12.28,longitude:109.20}});
 assert.equal(form.scrollTop,0,'GPS must not scroll the form');
const addressField=d.getElementById('deliveryAddress'),details=d.getElementById('deliveryDetails');
 assert.equal(addressField.readOnly,true);
 details.value='Apartment 123';details.dispatchEvent(new w.Event('input'));
 d.getElementById('deliveryLocate').click();gps({coords:{latitude:12.281,longitude:109.201}});
 assert.equal(addressField.value,'12.281000, 109.201000','new GPS overwrites stale address');
 assert.equal(details.value,'','new destination clears stale delivery instructions');
 d.getElementById('deliveryLocate').click();gps({coords:{latitude:12.28,longitude:109.20}});
 details.value='Apartment 123';details.dispatchEvent(new w.Event('input'));
 // No submit or calculation button: selecting GPS must request the fare automatically.
 for(let i=0;i<40&&greenCalls.length===0;i++)await new Promise(r=>setTimeout(r,50));
 assert.equal(greenCalls.length,1,'GPS selection automatically requests one delivery quote');assert.equal(greenCalls[0].action,'request');
 assert.equal(calls.length,0,'no order or invoice before actual delivery quote');
 assert.equal(d.getElementById('submit').disabled,true);
 assert.equal(d.getElementById('checkoutTotal').textContent,'—');
 greenState='confirmed';
 // Advance only the page clock past its poll deadline; wait for its normal timer.
 const originalNow=w.Date.now.bind(w.Date);w.Date.now=()=>originalNow()+5000;
 for(let i=0;i<40&&d.getElementById('checkoutNext').disabled;i++)await new Promise(r=>setTimeout(r,100));
 w.Date.now=originalNow;
 assert.ok(greenCalls.some(b=>b.action==='status'),'customer automatically polls the quote');
 assert.equal(vnd(d.getElementById('checkoutDeliveryFee').textContent),26450);
 assert.equal(vnd(d.getElementById('checkoutTotal').textContent),116450);
 assert.equal(d.getElementById('checkoutNext').disabled,false);
 d.getElementById('checkoutNext').click();
 assert.equal(d.getElementById('checkoutPayment').hidden,false);
 assert.equal(d.getElementById('submit').disabled,true);
 d.querySelector('[name=paymentMethod][value=sber]').click();await tick();
 assert.match(d.getElementById('checkoutFxAmount').textContent,/388,17/);
 d.querySelector('[name=paymentMethod][value=qr]').click();
 const oldAddress=details.value;
 details.value=oldAddress+' · changed';details.dispatchEvent(new w.Event('input'));
 assert.equal(d.getElementById('checkoutTotal').textContent,'—','changed address invalidates quote');
 details.value=oldAddress;details.dispatchEvent(new w.Event('input'));
 d.getElementById('checkoutNext').click();
 d.querySelector('[name=paymentMethod][value=qr]').click();
 submit();await tick();assert.equal(calls.length,1);assert.equal(d.getElementById('customerFields').disabled,true);
 const saved=JSON.parse(w.sessionStorage.getItem('umma-menu-pending'));assert.equal(saved.requestKey,calls[0].requestKey);assert.equal(saved.requestKey,greenCalls[0].requestKey);
 submit();await tick();const created=calls.filter(b=>b.action==='create');assert.equal(created.length,2);assert.equal(created[0].requestKey,created[1].requestKey);assert.equal(created[1].orderType,'delivery');assert.equal(created[1].paymentMethod,method);assert.equal(created[1].requestedCashVnd,undefined);assert.equal(created[1].latitude,12.28);assert.equal(created[1].name,undefined);assert.equal(created[1].phone,'+84901234567');assert.match(created[1].address,/26 Phạm Ngọc Thạch.*Apartment 123/);
 assert.equal(d.getElementById('success').hidden,false);assert.equal(w.sessionStorage.getItem('umma-menu-pending'),null);receipt=JSON.parse(w.sessionStorage.getItem('umma-menu-receipt'));assert.equal(receipt.trackingToken,'a'.repeat(64));assert.equal(receipt.orderType,'delivery');assert.equal(receipt.payment.amount,116450);assert.equal(receipt.deliveryFeeVnd,26450);
 const tracking=d.getElementById('receiptTracking');
 assert.equal(tracking.hidden,false);
 assert.equal(tracking.getAttribute('aria-disabled'),'true','tracking is disabled until pickup');
 assert.equal(tracking.hasAttribute('href'),false);
 const updateDelivery=async state=>{
  deliveryState=state;
  d.dispatchEvent(new w.Event('umma:fulfillment-realtime'));
  await tick();
 };
 // The pending form restores the international number as two fields.
 w.ummaPublicDelivery.restorePhone('+1 202 555 0123');
 assert.equal(country.value,'US');assert.equal(deliveryPhone.value,'2025550123');
 assert.equal(deliveryPhone.deliveryPhone(),'+12025550123');
 w.ummaPublicDelivery.resetPhone();
 assert.equal(country.value,'VN');assert.equal(deliveryPhone.value,'901234567');
 assert.equal(receipt.dispatchMode,'inhouse','mock receipt identifies UMMA courier delivery');
 assert.equal(d.getElementById('receiptCourierContact').hidden,false,'UMMA courier receipt offers its own courier chat');
 await updateDelivery('courier_assigned');
 assert.equal(tracking.hidden,false);
 assert.equal(tracking.getAttribute('aria-disabled'),'true','an assignment does not unlock tracking');
 await updateDelivery('picked_up');
 assert.equal(tracking.getAttribute('aria-disabled'),'false');
 const trackingUrl=new URL(tracking.href);
 assert.equal(trackingUrl.pathname,'/umma-global-mini-app/delivery-tracking.html');
 assert.equal(trackingUrl.searchParams.has('token'),false);
 const credentials=new URLSearchParams(trackingUrl.hash.slice(1));
 assert.equal(credentials.get('token'),receipt.trackingToken);
 assert.equal(credentials.get('requestKey'),receipt.requestKey);
 await updateDelivery('delivered');
 assert.equal(d.getElementById('receiptCourierContact').hidden,false,'the completed receipt still opens the delivery chat');
 assert.equal(d.getElementById('receiptCourierCall').hidden,true,'calls are removed on handover');
 let reopenedChat;
 w.ummaDeliveryChat={open:(id,button,key)=>{reopenedChat={id,button,key};}};
 d.getElementById('receiptCourierChat').click();
 assert.equal(reopenedChat.id,receipt.id);
 assert.equal(reopenedChat.key,receipt.requestKey);
 assert.equal(tracking.hidden,true);
 assert.equal(tracking.hasAttribute('href'),false);
 deliveryState='waiting_courier';
 assert.equal(w.localStorage.getItem(profileStorageKey),'+84901234567','the order override never changes the profile');
 assert.equal(deliveryPhone.value,'901234567','the override expires after the order is created');
 d.getElementById('newOrder').click();assert.equal(d.getElementById('deliveryFields').hidden,true);assert.equal(d.getElementById('deliveryAddress').disabled,true);
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 assert.equal(deliveryPhone.value,'901234567','the next order uses the saved profile number again');
 setPhone(profilePhone,'');
 profilePhone.form.requestSubmit();
 assert.equal(w.localStorage.getItem(profileStorageKey),'');
 assert.equal(deliveryPhone.value,'','removing the profile number clears an untouched prefill');
 d.querySelector('[data-change="1"]').click();
 d.getElementById('openCart').click();
 d.getElementById('continueCheckout').click();
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 d.getElementById('deliveryLocate').click();
 gps({coords:{latitude:12.28,longitude:109.20}});
 assert.equal(d.querySelector('[name=paymentMethod][value=cash]').disabled,true);
 const countBeforeMissingPhone=calls.filter(b=>b.action==='create').length;
 submit();await tick();
 assert.equal(calls.filter(b=>b.action==='create').length,countBeforeMissingPhone,'delivery needs a valid contact phone');
 setPhone(deliveryPhone,'0901234567');
 for(let i=0;i<50&&d.getElementById('checkoutNext').disabled;i++)await new Promise(r=>setTimeout(r,50));
 d.getElementById('checkoutNext').click();
 d.querySelector('[name=paymentMethod][value=qr]').click();
 submit();await tick(); // pay only after quote confirmation
 assert.equal(calls.filter(b=>b.action==='create').at(-1).requestedCashVnd,undefined);
 assert.equal(d.getElementById('success').hidden,false);
 d.getElementById('newOrder').click();
 grabCod=true;
 d.querySelector('[data-change="1"]').click();
 d.getElementById('openCart').click();
 d.getElementById('continueCheckout').click();
 d.querySelector('[name=checkoutOrderMode][value=delivery]').click();
 await tick();
 const cash=d.querySelector('[name=paymentMethod][value=cash]');
 assert.equal(cash.disabled,false,'Grab COD is available when the cafe enables dispatch');
 assert.equal(d.querySelector('[name=paymentMethod]:checked'),null);
 d.getElementById('deliveryLocate').click();
 gps({coords:{latitude:12.28,longitude:109.20}});
 d.getElementById('deliveryDetails').value='Scenia Bay apartment 123';d.getElementById('deliveryDetails').dispatchEvent(new w.Event('input'));
 setPhone(deliveryPhone,'0901234567');
 for(let i=0;i<50&&d.getElementById('checkoutNext').disabled;i++)await new Promise(r=>setTimeout(r,50));
 d.getElementById('checkoutNext').click();
 cash.click();
 submit();await tick();
 const cashOrder=calls.filter(b=>b.action==='create').at(-1);
 assert.equal(cashOrder.paymentMethod,'cash');
 assert.equal(cashOrder.requestedCashVnd,undefined);
 w.close();
}
console.log('PASS checkout UI: dine-in, return to cart, ruble conversion with delivery, QR prepayment, manual Green quote and 15% marked-up fee, no payment before quote, address invalidation, recipient phone, explicit GPS, zone guard, missing point, lost response, stable retry, saved pending request, order receipt links to live courier map and reset.');
let handler,rpcCalls=[];
const receiptQuery={select(){return this;},eq(){return this;},order(){return this;},limit(){return this;},async maybeSingle(){return {data:null,error:{code:'FIXTURE_UNAVAILABLE'}};}};
const db={from:()=>receiptQuery,rpc:async(name,args)=>{rpcCalls.push({name,args});return {data:{ok:true,order:{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',orderNumber:321,totalVnd:90000,status:'pending',paymentMethod:args.p_payment_method,paymentStatus:'pending'}}};}};
vm.runInNewContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/index.ts').replace(/^import .*;\n/gm,'')),{Deno:{serve:fn=>handler=fn,env:{get:()=> 'qa-secret'}},createClient:()=>db,paymentFor,crypto:webcrypto,TextEncoder,URL,Response,console});
const payload={action:'create',orderType:'delivery',requestKey:'12345678-1234-4123-8123-123456789abc',locationId:cafe.id,items:[{productId:product.id,quantity:1}],address:'Scenia Bay apartment',latitude:12.28,longitude:109.2,paymentMethod:'qr',amount:1,paymentStatus:'paid'};
const req=b=>handler(new Request('https://qa.invalid',{method:'POST',body:JSON.stringify(b)}));
let response=await req(payload),body=await response.json();assert.equal(response.status,201);assert.equal(rpcCalls[0].name,'submit_cafe_guest_delivery_v4');assert.match(body.trackingToken,/^[a-f0-9]{64}$/);assert.equal(body.payment.amount,90000);const token=body.trackingToken;response=await req(payload);assert.equal((await response.json()).trackingToken,token,'replay has same tracking token');assert.equal(rpcCalls[0].args.p_token_hash,await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(token)).then(b=>Buffer.from(b).toString('hex')));
response=await req({...payload,requestedCashVnd:500000});assert.equal(response.status,400);
response=await req({...payload,paymentMethod:'cash',requestedCashVnd:12.5});assert.equal(response.status,400);
response=await req({...payload,paymentMethod:'cash',requestedCashVnd:500000});assert.equal(response.status,201);
const cashRpc=rpcCalls.find(call=>call.name==='submit_cafe_guest_delivery_cash');
assert.equal(cashRpc.args.p_requested_cash_vnd,500000);
assert.equal(cashRpc.args.p_payment_method,undefined);
for(const paymentMethod of ['usd','eur','usdt']){
 const previous=rpcCalls.length;
 response=await req({...payload,paymentMethod});
 assert.equal(response.status,422);
 assert.equal(rpcCalls.length,previous);
}
response=await req({...payload,latitude:undefined});assert.equal(response.status,400);response=await req({...payload,orderType:'bogus'});assert.equal(response.status,400);
console.log('PASS delivery Edge handler: atomic RPC, stable HMAC token and hash, server QR total, invalid mode/point rejected.');
// Page remains useful on mobile browsers with no Notification API.
for(const ending of ['delivered','cancelled','network','stale','moving','road','waiting','tiles-failed','tiles-slow','tiles-recovered','basemaps-failed','regional-map','regional-map-failed','regional-map-slow']){
 let queue=[],removed=0,turn=0,points=[],markerMoves=[],fitted,roadPath,mapOptions,localStreets,tileTimeout,localOptions,regionalTimeout,rasterAdds=0,rasterRemoves=0;
 const tileEvents={},regionalEvents={};
 const dom=new JSDOM(read('delivery-tracking.html'),{url:'https://example.com/delivery-tracking.html#token='+'a'.repeat(64),runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;
 w.AbortController=AbortController;w.setTimeout=(fn,ms)=>{if(ms===3000)queue.push(fn);if(ms===4000)tileTimeout=fn;if(ms===6500)regionalTimeout=fn;return 1;};w.clearTimeout=()=>{};
 w.eval(read('js/cafe/public-menu-i18n.js'));
 const layer={addTo(){rasterAdds++;tileEvents.loading();return this;},on(name,fn){tileEvents[name]=fn;return this;},remove(){rasterRemoves++;}};
 w.L={map:(_element,options)=>{mapOptions=options;return {setView(){return this;},remove(){removed++;},fitBounds(bounds){fitted=bounds;},invalidateSize(){},getBounds(){},on(){},off(){}};},
  latLngBounds:()=>({contains:()=>true}),
  tileLayer:(_,options)=>{assert.equal(options.referrerPolicy,'origin');return layer;},
  canvas:options=>options,
  polyline(initial,style){
   if(style.renderer?.pane==='tilePane')return {addTo(){localStreets=initial;return this;}};
   if(style.weight===6){roadPath=initial;return {addTo(){return this;},remove(){}};}
   points=initial;return {addTo(){return this;},getLatLngs(){return points;},setLatLngs(next){points=next;}};
  }};
 w.UmmaMaps={marker:()=>({setZIndexOffset(){},setLatLng(fix){markerMoves.push(fix);}})};
 w.fetch=async()=>{turn++;if(turn===2&&ending==='network')throw Error();return new Response(JSON.stringify({ok:true,number:321,orderStatus:turn===2&&ending==='cancelled'?'cancelled':'preparing',state:turn===2&&ending==='delivered'?'delivered':turn===2&&ending==='cancelled'?'cancelled':'picked_up',destination:{latitude:12.31,longitude:109.2},...(ending==='waiting'||(turn===2&&ending==='stale')?{}:{latitude:turn===2&&ending==='moving'?12.30:12.28,longitude:109.2,updatedAt:new Date().toISOString()})}));};
 if(ending.startsWith('tiles-')||ending==='basemaps-failed'){
  w.UmmaNhaTrangRouter={
   route:async()=>null,
   streetLines:async()=>{
    if(ending==='basemaps-failed')throw Error('Street data unavailable');
    return [[[12.28,109.2],[12.31,109.2]]];
   }
  };
 }
 if(ending.startsWith('regional-map')){
  w.protomapsL={
   PmtilesSource:class{constructor(url){
    assert.equal(url,'https://example.com/assets/maps/nha-trang-v1.pmtiles');
    this.p={getZxy:async()=>{
     if(ending==='regional-map-failed')throw Error('Archive data unavailable');
     return {data:new ArrayBuffer(0)};
    }};
   }},
   leafletLayer:options=>{
    localOptions=options;
    return {paintRules:[],on(name,fn){regionalEvents[name]=fn;return this;},addTo(){regionalEvents.loading();},remove(){}};
   }
  };
 }
 if(ending==='road')w.UmmaNhaTrangRouter={route:async()=>({seconds:420,path:[{lat:12.28,lng:109.2},{lat:12.31,lng:109.2}]})};
 w.eval(read('js/cafe/public-tracking.js'));await tick();
 assert.equal(d.getElementById('map').hidden,false);
 if(ending==='waiting'){
  assert.match(d.getElementById('connection').textContent,/геолокацию курьера/);
  w.close();continue;
 }
 assert.ok(fitted);
 assert.equal(d.querySelector('header #status').textContent,w.ummaMenuI18n.t('Курьер в пути'));
 assert.equal(d.querySelector('header #orderNumber').textContent,w.ummaMenuI18n.t('Заказ №{number}',{number:321}));
 assert.equal(d.querySelector('#stages, #notify, #eta, #center, .tracking-sheet'),null);
 assert.equal(d.getElementById('connection').hidden,true);
 assert.equal(mapOptions.zoomControl,false);
 assert.equal(mapOptions.fadeAnimation,false);
 if(ending.startsWith('tiles-')||ending==='basemaps-failed'){
  if(ending==='tiles-slow'||ending==='tiles-recovered')tileTimeout();
  else{tileEvents.tileerror();tileEvents.load();}
  if(ending==='tiles-recovered')tileEvents.load();
  await tick();
  assert.equal(localStreets?.length,['tiles-failed','tiles-slow'].includes(ending)?1:undefined);
  assert.equal(d.getElementById('mapNotice').hidden,ending!=='basemaps-failed');
  assert.equal(d.getElementById('map').hidden,false);
  assert.equal(removed,0);
  w.close();continue;
 }
 if(ending.startsWith('regional-map')){
  assert.equal(localOptions.lang,'vi');
  assert.equal(localOptions.flavor,'light');
  assert.equal(rasterAdds,0,'the detailed regional map is the first source');
  if(ending==='regional-map-failed'){
   await assert.rejects(localOptions.url.getZxy(15,26000,15000),/Archive data unavailable/);
   assert.equal(rasterAdds,1,'external raster is used if the regional data is unavailable');
  }
  if(ending==='regional-map-slow'){
   regionalTimeout();
   assert.equal(rasterAdds,1,'slow regional data gets a temporary raster layer');
   regionalEvents.load();
   assert.equal(rasterRemoves,1,'the full regional map replaces the temporary raster layer');
  }
  assert.equal(d.getElementById('map').hidden,false);
  w.close();continue;
 }
 if(ending==='road'){assert.equal(roadPath.length,2);assert.equal(fitted.length,4,'route framing includes all path points and both pins');w.close();continue;}
 await queue.shift()();await tick();
 if(ending==='moving'){
  assert.equal(d.getElementById('map').hidden,false);
  assert.equal(markerMoves.length,1);
  assert.equal(points.length,2);
  assert.equal(d.getElementById('connection').hidden,true);
 }else if(ending==='network'||ending==='stale'){
  assert.equal(d.getElementById('map').hidden,false);
  assert.equal(removed,0);
  assert.match(d.getElementById('connection').textContent,/Последняя позиция курьера/);
 }else{
  assert.equal(d.getElementById('map').hidden,true,ending+' removes previous coordinates');
  assert.equal(removed,1);
 }
 assert.equal(w.Notification,undefined);w.close();
}
console.log('PASS tracking page: live map, terminal delivery/cancellation, stale/no connection retains the last fix, missing positions still render the map; unsupported Notification API does not crash.');
