import {JSDOM} from 'jsdom';import {existsSync,readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const html=readFileSync('staff.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const tick=()=>new Promise(r=>setTimeout(r,20));
const until=async(predicate)=>{for(let i=0;i<100&&!predicate();i++)await tick();assert.ok(predicate(),'payment UI did not reach the expected state');};
for(const [method,service] of [['cash','dine_in'],['qr','pickup'],['qr','delivery'],['sber','dine_in'],['kaspi','delivery'],['usdt','pickup']]){
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html',pretendToBeVisual:true}),w=dom.window,d=w.document,requests=[];w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.ummaKitchen={open(){}};w.qrcode=()=>({addData(){},make(){},createSvgTag(){return '<svg></svg>';}});
 w.eval(readFileSync('js/cafe/web-session.js','utf8'));w.ummaStaffAuth.save('a'.repeat(64));
 const order={id:'qa-order',orderNumber:444,totalVnd:25000};let created=0,paid=false,currentMethod=method;
 const viewport=new w.EventTarget();
 Object.assign(viewport,{height:760,offsetTop:0});
 Object.defineProperty(w,'visualViewport',{value:viewport});
 const foreign=!['cash','qr'].includes(method);
 const automatic=method==='qr'&&service==='pickup';
 const point={lat:12.25,lng:109.19};
 const zones=[[12.24,109.18],[12.26,109.18],[12.25,109.20]];
 w.ummaDeliveryLocation={chooseForLocation(location,confirm){assert.deepEqual(location.delivery_zone,zones);confirm(point);}};
 w.ummaMapLinks={coords:point=>point.lat.toFixed(6)+','+point.lng.toFixed(6)};
 const currency=method==='usdt'?'USDT':['tenge','kaspi'].includes(method)?'KZT':'RUB';
 const foreignPayment={currency,amount:currency==='USDT'?0.95431:82.15,bankName:'QA Bank',account:'QA-112233',network:currency==='USDT'?'Test network':null};
 w.confirm=()=>assert.fail('Payment confirmation must stay on the page');
 w.fetch=async(url,opts)=>{const b=opts?.body?JSON.parse(opts.body):{};requests.push({url,b});assert.equal(w.Telegram,undefined);
 let out={ok:true};if(url.endsWith('cafe-menu'))out={ok:true,products:[
  {id:'bread',name_ru:'Лепёшка',name_vi:'Bánh mì',price_vnd:25000,sku:'UMMA-CAFE-FLATBREAD'},
  {id:'pilaf',name_ru:'Плов',price_vnd:120000,sku:'UMMA-CAFE-PLOV'},
  {id:'extra-lamb',name_ru:'Добавка к шурпе — мясо ягнёнка',price_vnd:30000,sku:'UMMA-CAFE-SHURPA-EXTRA-LAMB'},

  {id:'qa-grill-0',name_ru:'Шашлык из ягнятины',price_vnd:12345,sku:'UMMA-CAFE-SHASHLIK-LAMB-PLATE'},
  {id:'qa-grill-1',name_ru:'Люля-кебаб',price_vnd:12345,sku:'UMMA-CAFE-LYULYA-PLATE'},
  {id:'qa-grill-2',name_ru:'Крылышки (4 шт.)',price_vnd:12345,sku:'UMMA-CAFE-GRILLED-WINGS-4-PLATE'},
  {id:'qa-wings-umma',name_ru:'Янтарное крыло QA',price_vnd:12345,sku:'UMMA-CAFE-GRILLED-WINGS-UMMA-16'},
  {id:'half-shurpa',name_ru:'Шурпа с мясом ягнёнка (½ порции)',price_vnd:45000,sku:'UMMA-CAFE-SHURPA-HALF'},
  {id:'half-pilaf',name_ru:'Плов (½ порции)',price_vnd:60000,sku:'UMMA-CAFE-PLOV-HALF'},
  {id:'ayran500',name_ru:'Айран с зеленью',price_vnd:40000,sku:'UMMA-CAFE-AYRAN-HERBS-500',weight_value:500,weight_unit:'ml'},
  {id:'damlama',name_ru:'Дамлама с мясом',price_vnd:150000,sku:'UMMA-CAFE-DAMLAMA-MEAT'},
  {id:'ayran300',name_ru:'Айран с зеленью',price_vnd:30000,sku:'UMMA-CAFE-AYRAN-HERBS-300',weight_value:300,weight_unit:'ml'},
  {id:'ugro',name_ru:'Угро',price_vnd:90000,sku:'UMMA-CAFE-UGRO-NOODLE-SOUP'},
 ],inventory:[],locations:[{id:'cafe',delivery_zone:zones}]};
 else if(url.endsWith('?paymentQuote='+method)){
  out={ok:true,currency,vndPerUnit:method==='sber'?312:56,quotedAt:new Date().toISOString(),source:method==='kaspi'?'ExchangeRate-API':'Google Finance'};
 }
 else{assert.ok(b.initData?.startsWith('web:'));if(b.action==='me')out={ok:true,user:{id:1000000000001,name:'Cashier',role:'employee'},assignments:[{location_id:'cafe',staff_role:'cashier',can_accept_payments:true}],locations:[{id:'cafe',name:'UMMA'}]};
 else if(b.action==='list')out.orders=created?[{
  id:order.id,order_number:order.orderNumber,total_vnd:order.totalVnd,order_type:service,location_id:'cafe',
  status:paid?'confirmed':'pending',created_via:'staff',staffRole:'cashier',canAcceptPayments:true,
  payment_status:paid?'paid':'pending',payment_method:foreign?'bank_transfer':currentMethod,
  cafe_order_items:[{product_name_ru:'Лепёшка',quantity:1}],
 }]:[];
 else if(b.action==='screenCreate')out={ok:true,id:'client-screen',screenToken:'b'.repeat(64)};
 else if(b.action==='options')out.methods={rub:true,sber:true,tenge:true,kaspi:true,usdt:true};
 else if(b.staffOrder){
  created++;assert.equal(b.items.length,1);assert.equal(b.items[0].quantity,1);
  assert.equal(b.orderType,service);
  if(service==='delivery'){
   assert.equal(b.dispatchMode,'manual');
   assert.equal(b.deliveryAddress,'Nha Trang 012\nТочка доставки: 12.250000,109.190000');
   assert.equal(b.customerPhone,'0901234567');
  }else{
   assert.equal(b.deliveryAddress,undefined);
  }
  if(foreign){
   assert.match(url,/cafe-counter-payment$/);assert.equal(b.method,method);assert.equal(b.action,'create');
   out={ok:true,order,payment:foreignPayment};
  }else{
   assert.equal(b.customerPhone,service==='delivery'?'0901234567':'');assert.equal(b.paymentMethod,method);out={ok:true,order};
  }
 }
 else if(b.action==='details'){assert.equal(foreign,true);out={ok:true,counter:true,paymentStatus:paid?'paid':'pending',paymentMethod:'bank_transfer',status:paid?'confirmed':'pending',payment:foreignPayment};}
 else if(b.action==='confirm'){assert.equal(foreign,true);assert.equal(b.reference,'QA-7777');assert.equal(b.verified,true);paid=true;}
 else if(b.action==='switch'){
  assert.equal(b.orderId,order.id);assert.equal(b.expectedMethod,currentMethod);currentMethod=b.method;
  out={ok:true,paymentMethod:b.method,paymentStatus:'pending',status:'pending'};
 }
 else if(b.action==='settle'){assert.equal(b.expectedMethod,currentMethod);if(method==='cash'){assert.equal(b.tenderedAmountVnd,50000);assert.equal(b.changeGivenVnd,25000);}paid=true;}
 else if(b.action==='payment')out={ok:true,payment:{qrPayload:'test-vietqr-with-25000',bankName:'Vietcombank',account:'123',reference:'UMMA 444'}};
 }
 return new Response(JSON.stringify(out));};
 w.eval(readFileSync('js/cafe/order-requests.js','utf8'));w.eval(readFileSync('js/cafe/web-operations.js','utf8'));await tick();await tick();
 assert.equal(d.getElementById('webWorkspace').hidden,false);assert.equal(d.querySelector('[data-web-tab="courier"]').hidden,true);
 assert.equal(d.body.dataset.workspace,'pos');
 assert.equal(d.getElementById('webCashViews').hidden,true);
 assert.deepEqual([...d.querySelectorAll('[data-counter-view]:not([hidden])')].map(b=>b.textContent.trim()),['Продажа','Заказы','Сообщения']);
 if(method==='qr'){
  const connect=d.getElementById('counterDisplayOpen'),dialog=d.getElementById('counterDisplayDialog');
  const language=d.getElementById('screenLanguageSetting'),layout=d.getElementById('screenLayout');
  dialog.showModal=()=>{dialog.open=true;};
  dialog.close=()=>{dialog.open=false;};
  assert.ok(connect.closest('.counter-header'));
  assert.ok(language.closest('.counter-header'));
  assert.equal(d.getElementById('counterPayment').hidden,true);
  language.value='en';language.dispatchEvent(new w.Event('change'));
  connect.click();
  assert.equal(dialog.open,true);
  layout.value='tablet-large';
  d.getElementById('screenPair').click();await tick();
  const pair=requests.find(r=>r.b.action==='screenCreate').b;
  assert.equal(pair.layout,'tablet-large');
  assert.equal(pair.language,'en');
  assert.match(d.getElementById('screenPairLink').href,/payment-screen.html#screen=/);
  assert.equal(d.getElementById('screenPair').hidden,true);
  assert.match(connect.textContent,/Табло клиента/);
  layout.value='monitor';layout.dispatchEvent(new w.Event('change'));await tick();
  dialog.close();
  language.value='vi';language.dispatchEvent(new w.Event('change'));await tick();
  const settings=requests.filter(r=>r.b.action==='screenSettings').map(r=>r.b);
  assert.equal(settings[0].layout,'monitor');
  assert.equal(settings[1].language,'vi');
  assert.equal(settings[1].layout,'monitor');
 }
 d.querySelector('[data-pos-add="bread"]').click();
 if(method==='cash'){
  const groups=()=>[...d.querySelectorAll('.counter-catalog-group h2')].map(heading=>heading.textContent);
  const items=()=>[...d.querySelectorAll('[data-pos-product]')].map(card=>card.dataset.posProduct);
  assert.deepEqual(groups(),['Супы','Горячее','Шашлык','Выпечка','Напитки']);
  assert.deepEqual(items(),['extra-lamb','ugro','half-shurpa','damlama','pilaf','half-pilaf','qa-grill-2','qa-grill-1','qa-grill-0','qa-wings-umma','bread','ayran300','ayran500']);
  const extraLamb=d.querySelector('[data-pos-product="extra-lamb"]');assert.match(extraLamb.textContent,/30[\s\u00a0]000/);d.querySelector('[data-pos-add="extra-lamb"]').click();assert.equal(extraLamb.querySelector('[data-pos-count]').textContent,'1');d.querySelector('[data-pos-remove="extra-lamb"]').click();
  const halfShurpa=d.querySelector('[data-pos-product="half-shurpa"]');
  assert.match(halfShurpa.textContent,/45\s*000/);
  halfShurpa.querySelector('[data-pos-add]').click();
  assert.equal(halfShurpa.querySelector('[data-pos-count]').textContent,'1');
  d.querySelector('[data-pos-remove="half-shurpa"]').click();
  d.querySelector('[data-pos-add="half-pilaf"]').click();
  assert.equal(d.querySelector('[data-pos-product="half-pilaf"] [data-pos-count]').textContent,'1');
  d.querySelector('[data-pos-remove="half-pilaf"]').click();
  for(const category of d.querySelectorAll('[data-pos-category]')){
   const image=category.querySelector('img');
   const artwork='assets/menu-category-art/'+category.dataset.posCategory+'.webp';
   assert.equal(image.getAttribute('src'),artwork);
   assert.equal(image.alt,'');
   assert.ok(existsSync(artwork));
  }
  d.querySelector('[data-pos-category="grill"]').click();
  assert.deepEqual(items(),['qa-grill-2','qa-grill-1','qa-grill-0','qa-wings-umma']);
  for(const id of items()){
   const card=d.querySelector('[data-pos-product="'+id+'"]');
   card.querySelector('[data-pos-add]').click();
   assert.equal(card.querySelector('[data-pos-count]').textContent,'1');
   card.querySelector('[data-pos-remove]').click();
  }
  const drinks=d.querySelector('[data-pos-category="drinks"]');
  drinks.querySelector('img').click();
  assert.equal(drinks.getAttribute('aria-pressed'),'true');
  assert.deepEqual(items(),['ayran300','ayran500']);
  assert.match(d.querySelector('[data-pos-product="ayran500"]').textContent,/500 мл/);
  const search=d.getElementById('posSearch');
  const filter=value=>{search.value=value;search.dispatchEvent(new w.Event('input',{bubbles:true}));};
  filter('Угро');
  assert.deepEqual(items(),['ugro']);
  assert.equal(d.querySelector('[data-pos-category="all"]').getAttribute('aria-pressed'),'true');
  filter('айран 500');
  assert.deepEqual(items(),['ayran500']);
  filter('нет такого блюда');
  assert.match(d.getElementById('posProducts').textContent,/ничего нет/);
  filter('');
  assert.equal(d.querySelector('[data-pos-product="bread"] [data-pos-count]').textContent,'1');
 }
 if(method==='qr'){
  await new Promise(resolve=>setTimeout(resolve,135));
  const draft=requests.filter(r=>r.b.action==='screenDraft').at(-1).b;
  assert.deepEqual(draft.lines,[{name:'Лепёшка',name_ru:'Лепёшка',name_en:'',name_vi:'Bánh mì',quantity:1,unitPrice:25000,sku:'UMMA-CAFE-FLATBREAD'}]);
  assert.equal(draft.method,null);
 }
 assert.match(d.getElementById('posTotal').textContent,/25/);
 const checkout=d.getElementById('counterCheckout');
 assert.equal(checkout.disabled,true);
 d.querySelector('[data-pos-service='+service+']').click();
 if(service==='delivery'){
  assert.equal(d.getElementById('posDeliveryFields').hidden,false);
  d.getElementById('posDeliveryAddress').value='Nha Trang 012';
  d.getElementById('posDeliveryPhone').value='0901234567';
  d.getElementById('posDeliveryPhone').dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.equal(checkout.disabled,true);
  d.getElementById('posDeliveryMap').click();
 }
 assert.equal(checkout.disabled,false);
 d.getElementById('posCartJump').click();
 assert.equal(d.getElementById('counterSale').dataset.basket,'open');
 checkout.click();
 assert.equal(d.getElementById('counterSale').hidden,true);
 assert.equal(d.getElementById('counterSummaryToolbar').hidden,false);
 d.getElementById('counterAddProducts').click();
 assert.equal(d.getElementById('counterSale').hidden,false);
 assert.equal(d.getElementById('counterSale').dataset.basket,undefined,'returning from draft payment reveals the mobile catalog');
 assert.equal(d.querySelector('[data-pos-service='+service+']').getAttribute('aria-pressed'),'true','service persists');
 assert.match(d.getElementById('posTotal').textContent,/25/,'draft items persist');
 assert.equal(created,0,'returning to catalog does not create an order');
 checkout.click();
 assert.equal(d.getElementById('counterSale').hidden,true);
 d.querySelector('[data-counter-method='+method+']').click();await tick();d.getElementById('posCash').value='50000';
 if(['sber','kaspi'].includes(method)){
  const preview=d.getElementById('posFxInfo');
  assert.equal(preview.hidden,false);
  assert.match(preview.textContent,method==='sber'?/80,13.*Google Finance/:/446,43.*ExchangeRate-API/);
 }
 if(method==='cash'){
  const field=d.getElementById('posCash');
  let layoutHeight=760;
  Object.defineProperty(d.documentElement,'clientHeight',{get:()=>layoutHeight});
  w.matchMedia=()=>({matches:true});
  field.focus();
  field.dispatchEvent(new w.Event('input',{bubbles:true}));
  assert.match(d.getElementById('posCashDue').textContent,/25[.  ]000/);
  assert.match(d.getElementById('posChange').textContent,/Сдача 25[.  ]000/);
  const controls=field.closest('.counter-payment-controls');
  assert.equal(controls.contains(d.getElementById('posSubmit')),true);
  layoutHeight=viewport.height=350;
  w.dispatchEvent(new w.Event('resize'));
  assert.equal(d.body.classList.contains('counter-cash-keyboard'),true);
  assert.equal(controls.style.getPropertyValue('--counter-keyboard-inset'),'0px');
  layoutHeight=760;
  viewport.offsetTop=40;
  viewport.dispatchEvent(new w.Event('resize'));
  assert.equal(controls.style.getPropertyValue('--counter-keyboard-inset'),'370px');
  viewport.offsetTop=0;
  viewport.height=760;
  viewport.dispatchEvent(new w.Event('resize'));
  assert.equal(d.body.classList.contains('counter-cash-keyboard'),false);
  assert.equal(field.value,'50000');
 }
 const form=d.getElementById('posForm');form.dispatchEvent(new w.Event('submit',{cancelable:true}));form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();await tick();assert.equal(created,1,'double tap cannot create two sales');
 assert.equal(paid,method==='cash');if(method!=='cash')await until(()=>!d.getElementById('posConfirmQr').hidden&&d.getElementById('counterBankDetails').textContent.includes(method==='qr'?'UMMA 444':'QA-112233'));assert.equal(d.getElementById('posConfirmQr').hidden,method==='cash');
 // Reconciliation changes the line shape after creation; payment details must stay usable.
 if(method==='qr'){await until(()=>requests.filter(r=>r.b.action==='list').some(r=>r.b.includePaymentProof));d.dispatchEvent(new w.Event('umma:cafe-events'));await tick();await until(()=>!d.getElementById('posConfirmQr').hidden&&!!d.getElementById('posQr').querySelector('svg'));}
 if(method==='qr'){
  await new Promise(resolve=>setTimeout(resolve,135));
  const presentation=requests.filter(r=>r.b.action==='screenSelect').at(-1).b;
  assert.equal(presentation.orderId,order.id);
  assert.ok(presentation.revision>requests.find(r=>r.b.action==='screenDraft').b.revision);
  const byId=id=>d.getElementById(id);
  const switchTo=async id=>{
   byId('counterSwitchPayment').click();
   assert.equal(byId('posQr').closest('#posReceipt').hidden,true);
   d.querySelector('[data-counter-method='+id+']').click();
   byId('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
   await tick();
   assert.match(byId('posOrderNumber').textContent,/444/);
   assert.equal(created,1);
   assert.equal(paid,false);
  };
  await switchTo('cash');
  assert.equal(byId('posCashLabel').hidden,false);
  assert.equal(byId('posQr').querySelector('svg'),null);
  assert.equal(byId('counterSwitchPayment').hidden,false);
  assert.equal(byId('posPaymentHint').textContent,'');
  await switchTo('qr');
 }
 if(method!=='cash'){
  assert.equal(d.getElementById('counterPayment').hidden,false);
  const byId=id=>d.getElementById(id);
  assert.equal(Boolean(byId('posQr').querySelector('svg')),method==='qr');
  assert.match(byId('counterBankDetails').textContent,foreign?/QA-112233/:/UMMA 444/);
  if(currency==='USDT')assert.match(byId('counterBankDetails').textContent,/Test network/);
  byId('posConfirmQr').click();assert.equal(paid,false);
  byId('counterPaymentVerified').click();
  if(foreign){
   assert.equal(byId('posConfirmQr').disabled,true);
   byId('counterPaymentReference').value='QA-7777';
   byId('counterPaymentReference').dispatchEvent(new w.Event('input',{bubbles:true}));
  }
  if(automatic){
   paid=true;
   d.dispatchEvent(new w.Event('umma:cafe-events'));
  }else byId('posConfirmQr').click();
  await tick();
  assert.equal(paid,true);assert.equal(byId('posConfirmQr').hidden,true);
 }
 assert.equal(d.getElementById('counterPayment').hidden,true);
 assert.equal(d.getElementById('counterOrders').hidden,false);
 const saleCard=d.querySelector('[data-counter-order="qa-order"]');
 assert.equal(d.activeElement,saleCard.querySelector('summary'));
 assert.match(saleCard.textContent,/№444.*Оплачено/);
 assert.ok(saleCard.querySelector('[data-counter-action="'+(service==='delivery'?'start':'issue')+'"]'));
 assert.equal(d.getElementById('counterStatus').textContent,'');
 if(method==='cash')assert.match(saleCard.querySelector('.counter-order-payment-note').textContent,/Сдача 25[.  ]000/);
 else assert.equal(saleCard.querySelector('.counter-order-payment-note'),null);
 assert.equal(d.getElementById('posCart').querySelector('[data-id]'),null);
 w.close();
}
// The server commits before the response is lost. Checking the order reuses its operation key.
{
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html',pretendToBeVisual:true});
 const w=dom.window,d=w.document,keys=[];
 w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.ummaKitchen={open(){}};
 w.fetch=async(url,options)=>{
  const body=JSON.parse(options?.body||'{}');
  let out={ok:true};
  if(url.endsWith('cafe-menu'))out.products=[{id:'tea',name_ru:'Чай',price_vnd:50000}];
  if(body.action==='me')Object.assign(out,{user:{id:1,role:'employee'},locations:[{id:'cafe',name:'UMMA'}],
   assignments:[{location_id:'cafe',staff_role:'cashier',can_accept_payments:true}]});
  if(body.action==='list')out.orders=[];
  if(body.staffOrder){
   keys.push(body.requestKey);
   if(keys.length===1)throw Error('Response lost');
   out.order={id:'recovered',orderNumber:445,totalVnd:50000};
  }
  if(body.action==='settle')assert.fail('Recovering the order must not mark it paid');
  return new Response(JSON.stringify(out));
 };
 for(const script of ['web-session','order-requests','web-operations']){
  w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
  if(script==='web-session')w.ummaStaffAuth.save('a'.repeat(64));
 }
 await tick();
 d.querySelector('[data-pos-add]').click();
 d.querySelector('[data-pos-service=pickup]').click();
 d.getElementById('counterCheckout').click();
 d.querySelector('[data-counter-method=usdt]').click();
 await tick();
 assert.equal(d.getElementById('posSubmit').disabled,true);
 assert.match(d.getElementById('counterMethodStatus').textContent,/не настроены/);
 d.getElementById('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 assert.equal(keys.length,0);
 d.querySelector('[data-counter-method=cash]').click();
 d.getElementById('posCash').value='50000';
 d.getElementById('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await tick();
 d.querySelector('#webPos [data-cafe-recovery] button').click();
 await tick();
 assert.equal(keys.length,2);
 assert.equal(keys[0],keys[1]);
 assert.match(d.getElementById('posOrderNumber').textContent,/№445/);
 assert.equal(d.getElementById('counterPayment').hidden,false);
 assert.equal(d.getElementById('posPaymentHint').textContent,'');
 assert.equal(d.getElementById('counterSummaryToolbar').hidden,true);
 assert.equal(d.getElementById('posCashLabel').hidden,false);
 assert.equal(d.querySelector('#posCart [data-id]'),null);
 w.close();
}
// Kitchen readiness reaches the open counter and remains visible until handoff.
{
 const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,url:'https://qa.invalid/staff.html'});
 const w=dom.window,d=w.document,spoken=[];
 w.AbortSignal=AbortSignal;
 w.scrollTo=()=>{};
 w.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
 w.speechSynthesis={speak(utterance){spoken.push(utterance.text);utterance.onend();}};
 w.qrcode=()=>({addData(){},make(){},createSvgTag(){return '<svg></svg>';}});
 w.localStorage.setItem('umma_kitchen_order_voice','off');
 const pickup={id:'pickup',order_number:165,order_type:'pickup',location_id:'cafe',staffRole:'cashier',
  created_via:'staff',payment_status:'paid',status:'preparing',cafe_order_items:[]};
 const dineIn={...pickup,id:'dine-in',order_number:166,order_type:'dine_in',payment_status:'pending'};
 const delivery={...pickup,id:'delivery',order_number:167,order_type:'delivery'};
 const otherCafe={...pickup,id:'other-cafe',order_number:168,location_id:'other'};
 const orders=[pickup,dineIn,delivery,otherCafe];
 w.fetch=async(url,options)=>{
  const body=options?.body?JSON.parse(options.body):{};
  if(url.endsWith('cafe-menu'))return Response.json({ok:true,products:[],inventory:[],locations:[{id:'cafe'}]});
  if(body.action==='me')return Response.json({ok:true,user:{id:1000000000001,role:'employee'},
   assignments:[{location_id:'cafe',staff_role:'cashier',can_accept_payments:true}],locations:[{id:'cafe',name:'UMMA'}]});
  if(body.action==='pair'||body.action==='revoke'){
   assert.match(url,/cafe-pickup-board$/);
   assert.equal(body.locationId,'cafe');
   assert.match(body.initData,/^web:/);
   if(body.action==='revoke')assert.equal(body.token,'b'.repeat(64));
   return Response.json({ok:true,token:'b'.repeat(64)});
  }
  if(body.action==='updateStatus'){
   assert.equal(body.status,'completed');
   assert.equal(body.note,'counter_pickup_call');
   orders.find(order=>order.id===body.orderId).status=body.status;
  }
  return Response.json({ok:true,orders});
 };
 for(const script of ['web-session','order-requests','kitchen-live','web-operations']){
  if(script==='kitchen-live')Object.defineProperty(d,'currentScript',{configurable:true,value:{src:'https://qa.invalid/js/cafe/kitchen-live.js'}});
  w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
  if(script==='kitchen-live')delete d.currentScript;
  if(script==='web-session')w.ummaStaffAuth.save('a'.repeat(64));
 }
 await tick();
 const refresh=async()=>{d.dispatchEvent(new w.Event('umma:fulfillment-realtime'));await tick();};
 const label=d.getElementById('counterReadyMessage');
 const open=d.getElementById('counterReadyOpen');
 assert.equal(d.body.dataset.workspace,'pos');
 assert.equal(open.hidden,true);
 for(const order of orders)order.status='ready';
 await refresh();
 assert.equal(label.textContent,'Выдать заказ №165');
 assert.equal(d.getElementById('counterSale').hidden,false);
 assert.deepEqual(spoken,[]);
 open.click();
 await tick();
 assert.equal(d.getElementById('counterOrders').hidden,false);
 assert.equal(d.getElementById('counterOrderFilter').value,'ready');
 assert.equal(d.getElementById('counterIssue'),null);
 assert.match(d.querySelector('#counterOrderList .counter-card--ready').textContent,/Готов к выдаче.*Выдано/);
 assert.equal(d.querySelector('#pickupPair').closest('section').id,'counterOrders');
 const pair=d.getElementById('pickupPair');
 const link=d.getElementById('pickupPairLink');
 pair.click();
 await tick();
 assert.equal(link.hidden,false);
 assert.equal(new URL(link.href).pathname,'/pickup-board.html');
 assert.match(link.hash,/^#screen=b{64}$/);
 assert.ok(d.querySelector('#pickupPairQr svg'));
 d.getElementById('pickupUnpair').click();
 await tick();
 assert.equal(link.hidden,true);
 assert.equal(link.hasAttribute('href'),false);
 assert.deepEqual(spoken,['Выдать заказ номер 165.']);
 dineIn.payment_status='paid';
 await refresh();
 assert.equal(label.textContent,'К выдаче: №165, №166');
 await refresh();
 assert.deepEqual(spoken,['Выдать заказ номер 165.','Выдать заказ номер 166.']);
 d.querySelector('[data-counter-action="issue"][data-order-id="pickup"]').click();
 await tick();
 assert.equal(label.textContent,'Выдать заказ №166');
 d.querySelector('[data-counter-action="issue"][data-order-id="dine-in"]').click();
 await tick();
 assert.equal(open.hidden,true);
 assert.equal(label.textContent,'');
 assert.equal(spoken.length,2);
 w.close();
}
// The customer screen tracks the draft, switches payment method with the same order and removes old QR codes.
{
 const dom=new JSDOM(readFileSync('payment-screen.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),{runScripts:'outside-only',pretendToBeVisual:true,url:'https://qa.invalid/payment-screen.html#screen='+'b'.repeat(64)});
 const w=dom.window,d=w.document;
 w.AbortSignal=AbortSignal;
 let callback,fail=false;
 const lines=[{name:'Лепёшка <из печи>',name_ru:'Лепёшка <из печи>',name_en:'Flatbread',name_vi:'Bánh mì',quantity:2,unitPrice:25000,sku:'UMMA-CAFE-FLATBREAD'}];
 let view={order:null,draft:null,layout:'tablet-small'};
 w.setTimeout=fn=>{callback=fn;return 1;};w.clearTimeout=()=>{};
 w.qrcode=()=>({addData(p){assert.equal(p,'QR amount 50000');},make(){},createSvgTag(){return '<svg></svg>';}});
 w.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);
  assert.deepEqual(Object.keys(body).sort(),['action','screenToken']);
  assert.equal(body.action,'screenPoll');
  if(fail)throw Error('offline');
  return new Response(JSON.stringify({ok:true,...view}));
 };
 w.eval(readFileSync('js/cafe/product-photo.js','utf8'));
 w.eval(readFileSync('js/cafe/payment-screen.js','utf8'));await tick();
 assert.equal(d.getElementById('screenWelcome').hidden,false);
 view={draft:{total:50000,method:null,lines},order:null,layout:'tablet-small'};
 await callback();
 assert.equal(d.getElementById('screenWelcome').hidden,true);
 assert.match(d.getElementById('screenItems').textContent,/Лепёшка <из печи>2 порции/);
 assert.match(d.getElementById('screenTotal').textContent,/50/);
 assert.match(d.querySelector('#screenItems img').src,/flatbread-white-v2/);
 assert.equal(d.querySelector('#screenItems small').textContent,'2 порции');
 assert.equal(w.localStorage.getItem('umma:customer-display-token'),'b'.repeat(64));
 assert.equal(d.documentElement.dataset.displayLayout,'tablet-small');
 assert.equal(d.getElementById('screenQr').hidden,true);
 view.language='vi';await callback();
 assert.equal(d.documentElement.lang,'vi');
 assert.match(d.getElementById('screenNumber').textContent,/Đơn hàng của bạn/);
 assert.match(d.getElementById('screenItems').textContent,/Bánh mì2 phần/);
 view.language='en';await callback();
 assert.match(d.getElementById('screenItems').textContent,/Flatbread2 portions/);
 view.language='ru';await callback();
 view={order:{number:10,total:50000,paymentStatus:'pending',status:'pending',method:'qr',lines},
  payment:{qrPayload:'QR amount 50000',bankName:'VCB',account:'123',reference:'UMMA 10'}};
 await callback();
 assert.ok(d.querySelector('#screenQr svg'));
 assert.match(d.getElementById('screenStatus').textContent,/Ожидает оплаты/);
 assert.match(d.getElementById('screenInstruction').textContent,/Сканируйте QR-код/);
 view={order:{...view.order,method:'kaspi',foreignTotal:{amount:1000,currency:'KZT'}},transfer:{phone:'+77000000001',bank:'Kaspi',recipient:'QA'}};
 await callback();
 assert.equal(d.getElementById('screenTransfer').hidden,false);
 assert.equal(d.getElementById('screenTransferPhone').textContent,'+7 700 000 00 01');
 assert.match(d.getElementById('screenMethod').textContent,/Kaspi · KZT/);
 view={order:{...view.order,method:'cash',foreignTotal:null},cashReceived:75000,cashChange:25000};

 await callback();
 assert.equal(d.querySelector('#screenQr svg'),null);
 assert.match(d.getElementById('screenMethod').textContent,/Наличными/);
 assert.equal(d.getElementById('screenTransferPhone').textContent,'');
 assert.equal(d.getElementById('screenCashSummary').hidden,false);
 assert.match(d.getElementById('screenChangeAmount').textContent,/25[.\s]000/);
 view.order.paymentStatus='paid';
 await callback();
 assert.match(d.getElementById('screenNumber').textContent,/№10/);
 assert.match(d.getElementById('screenStatus').textContent,/Оплата прошла успешно/);
 assert.match(d.getElementById('screenChangeAmount').textContent,/25[.\s]000/);
 view.cashReceived=50000;view.cashChange=0;await callback();
 assert.equal(d.getElementById('screenCashSummary').hidden,false);
 assert.match(d.getElementById('screenChangeAmount').textContent,/^0/);
 assert.equal(d.getElementById('screenWelcome').hidden,true,'keep the paid receipt during handoff');
 view.order.status='completed';await callback();
 assert.equal(d.getElementById('screenWelcome').hidden,false,'return to the welcome poster after handoff');
 assert.equal(d.getElementById('screenCashSummary').hidden,true);
 assert.equal(d.getElementById('screenItems').hidden,true);
 view.order.status='pending';
 view.order.paymentStatus='pending';view.order.method='qr';
 view.payment={qrPayload:'QR amount 50000'};
 await callback();assert.ok(d.querySelector('#screenQr svg'));
 assert.equal(d.getElementById('screenCashSummary').hidden,true);
 fail=true;await callback();
 assert.equal(d.querySelector('#screenQr svg'),null);assert.equal(d.getElementById('screenItems').hidden,true);
 w.close();
}
{
 const order={id:'shared-order',order_number:501,location_id:'cafe',created_via:'customer',order_type:'pickup',
  status:'pending',payment_status:'pending',payment_method:'cash',requires_prepayment:true,canAcceptPayments:true,
  staffRole:'kitchen',created_at:'2026-11-20T10:00:00Z',total_vnd:50000,cafe_order_items:[{product_name_ru:'Плов',quantity:1}]};
 const payments=[],handoffs=[];
 let holdCounterList=false,releaseCounterList;
 const respond=(data,status=200)=>Response.json(data,{status});
 const actorFrom=body=>body.initData==='web:'+'a'.repeat(64)?11:12;
 async function fetchShared(url,options){
  const body=JSON.parse(options?.body||'{}');
  const actor=actorFrom(body);
  if(url.endsWith('cafe-menu'))return respond({ok:true,products:[{id:'pilaf',name_ru:'Плов',price_vnd:50000}]});
  if(body.action==='me')return respond({ok:true,user:{id:actor,role:'employee'},locations:[{id:'cafe',name:'UMMA'}],
   assignments:[{location_id:'cafe',staff_role:'kitchen',can_accept_payments:true}]});
  if(body.action==='list'){
   const snapshot=respond({ok:true,orders:[{...order}],staffRole:'kitchen',locationIds:['cafe'],actorTelegramId:actor});
   if(actor===11&&holdCounterList&&!body.workspace){
    holdCounterList=false;
    await new Promise(resolve=>{releaseCounterList=resolve;});
   }
   return snapshot;
  }
  if(body.action==='updatePayment'){
   if(order.payment_status==='pending'){
    payments.push({actor,tendered:body.tenderedAmountVnd});
    Object.assign(order,{payment_status:'paid',status:'confirmed',paid_by_telegram_id:actor});
   }
   return respond({ok:true,order:{paidByTelegramId:order.paid_by_telegram_id}});
  }
  if(body.action==='updateStatus'){
   if(body.status===order.status)return respond({ok:false,error:'Order already has this status'},400);
   if(body.status==='preparing'){
    Object.assign(order,{status:'preparing',accepted_by_telegram_id:actor,preparation_station:'kitchen',preparationActor:'Кухня QA'});
   }else if(body.status==='ready'){
    assert.equal(actor,order.accepted_by_telegram_id);
    order.status='ready';
   }else if(body.status==='completed'){
    assert.equal(order.status,'ready');
    assert.equal(body.note,'counter_pickup_call');
    order.status='completed';
    handoffs.push(actor);
   }
  }
  return respond({ok:true});
 }
 function openPhone(token){
  const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html',pretendToBeVisual:true});
  const w=dom.window;
  w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.fetch=fetchShared;
  for(const script of ['web-session','kitchen','web-operations']){
   w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
   if(script==='web-session')w.ummaStaffAuth.save(token.repeat(64));
  }
  return w;
 }
 const [first,second]=[openPhone('a'),openPhone('b')];
 const click=(w,selector)=>w.document.querySelector(selector).click();
 const text=(w,id)=>w.document.getElementById(id).textContent;
 const feed=w=>w.document.dispatchEvent(new w.Event('umma:fulfillment-realtime'));
 const kitchenCard=()=>second.document.querySelector('[data-kitchen-order="shared-order"]');
 const issueButton=w=>w.document.querySelector('#counterOrderList [data-counter-action=issue]');
 try{
  await tick();
  for(const w of [first,second]){
   click(w,'[data-work-mode=pos]');
   click(w,'[data-counter-view=orders]');
  }
  await tick();
  for(const w of [first,second]){
   assert.equal(text(w,'counterOrderBadge'),'1');
   assert.equal(text(w,'counterPaymentFilter'),'К оплате · 1');
   const card=w.document.querySelector('[data-counter-order="shared-order"]');
   assert.equal(card.querySelector('.counter-order-mark.is-new'),null,'unpaid prepayment remains in the payment queue, not the preparation queue');
   card.querySelector('summary').click();
   assert.equal(card.querySelector('details').open,true);
   assert.equal(text(w,'counterOrderBadge'),'1','viewing an order keeps it new');
   click(w,'#counterPaymentFilter');
   assert.equal(w.document.getElementById('counterOrderFilter').value,'payment');
   assert.equal(w.document.querySelectorAll('#counterOrderList [data-counter-action=pay]').length,1);
   w.document.getElementById('counterStatus').textContent='Заказ №500 · Сдача 25.000 ₫';
   click(w,'#counterOrderList [data-counter-action=pay]');
   assert.equal(text(w,'counterStatus'),'');
   assert.equal(w.document.getElementById('posReceipt').hidden,true);
   assert.match(text(w,'counterPaymentSummary'),/Заказ №501.*К оплате/);
   assert.equal(text(w,'counterPaymentBack'),'К заказу');
   assert.equal(w.document.querySelector('[data-counter-view=orders]').getAttribute('aria-current'),'page');
  }
  await tick();
  for(const [w,received] of [[first,60000],[second,90000]]){
   w.document.getElementById('posCash').value=String(received);
   w.document.getElementById('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
  }
  await tick();
  assert.deepEqual(payments,[{actor:11,tendered:60000}]);
  assert.match(text(first,'posResult'),/Получено.*Сдача/);
  assert.match(text(second,'posResult'),/Заказ уже оплачен/);
  assert.doesNotMatch(text(second,'posResult'),/Сдача/);
  for(const w of [first,second]){
   assert.equal(text(w,'counterPaymentFilter'),'К оплате · 0');
   assert.equal(text(w,'counterOrderBadge'),'1','paid customer order still needs preparation');
   click(w,'#counterPaymentBack');
   assert.equal(w.document.getElementById('counterOrderFilter').value,'active');
   assert.ok(w.document.querySelector('[data-counter-order="shared-order"] .counter-order-mark.is-new'),'payment unlocks the new preparation marker');
   assert.equal(w.document.activeElement.closest('[data-counter-order]')?.dataset.counterOrder,'shared-order');
  }
  assert.equal(issueButton(first).textContent,'Собрать и выдать');
  click(second,'#counterExit');
  await tick();
  assert.equal(first.document.body.dataset.workspace,'pos');
  assert.equal(second.document.body.dataset.workspace,'kitchen');
  kitchenCard().querySelector('[data-new-status=preparing]').click();
  await tick();
  feed(first);
  await tick();
  assert.equal(issueButton(first),null,'another employee is preparing the order');
  assert.equal(first.document.getElementById('counterOrderBadge').hidden,true);
  assert.match(first.document.querySelector('.counter-order-stage').textContent,/Готовится/);
  assert.equal(first.document.querySelector('.counter-order-mark'),null);
  kitchenCard().querySelector('[data-new-status=ready]').click();
  await tick();
  feed(first);
  await tick();
  assert.equal(kitchenCard(),null);
  assert.match(text(first,'counterReadyMessage'),/Выдать заказ №501/);
  assert.equal(issueButton(first).textContent,'Выдано');
  click(second,'[data-web-tab=pos]');
  click(second,'[data-counter-view=orders]');
  await tick();
  holdCounterList=true;
  feed(first);
  assert.equal(typeof releaseCounterList,'function');
  issueButton(first).click();
  issueButton(second).click();
  await tick();
  assert.deepEqual(handoffs,[11]);
  assert.equal(text(first,'counterStatus'),'');
  assert.equal(text(second,'counterStatus'),'');
  releaseCounterList();
  await tick();
  for(const w of [first,second]){
   assert.equal(issueButton(w),null);
   assert.equal(text(w,'counterReadyMessage'),'');
  }
  Object.assign(order,{status:'confirmed',accepted_by_telegram_id:null});
  feed(first);feed(second);
  await tick();
  assert.equal(text(first,'counterOrderBadge'),'1');
  click(first,'#counterOrderList [data-counter-action=start]');
  await tick();
  feed(second);
  await tick();
  assert.equal(order.status,'preparing');
  assert.equal(order.accepted_by_telegram_id,11);
  for(const w of [first,second])assert.equal(w.document.getElementById('counterOrderBadge').hidden,true);
  console.log('PASS two staff sessions: live queue badges, shared cash payment winner, counter-to-kitchen handoff, one issue, and stale response reconciliation.');
 }finally{first.close();second.close();}
}
// A kitchen/counter employee sees the inbox only after the server authorizes it.
{
 const {window:w}=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html?work=counter',pretendToBeVisual:true});
 const d=w.document,byId=id=>d.getElementById(id),spoken=[];
 const viewport=new w.EventTarget();
 Object.assign(viewport,{height:768,scale:1});
 Object.defineProperty(w,'visualViewport',{value:viewport});
 Object.defineProperty(d.documentElement,'clientHeight',{value:768});
 w.AbortSignal=AbortSignal;
 w.ummaKitchen={open(){}};
 w.ummaKitchenLive={speakCounterAlert:async text=>{spoken.push(text);return true;}};
 const product={id:'bread',name_ru:'Лепёшка',price_vnd:25000};
 let client={id:'customer',name:'Клиент',unread:0};
 const message={id:'first',direction:'customer',body:'Есть плов?',created_at:'2026-11-28T12:00:00Z'};
 let confirmAccess;
 const access=new Promise(resolve=>{confirmAccess=resolve;});
 w.fetch=async(url,options)=>{
  if(url.endsWith('cafe-menu'))return Response.json({ok:true,products:[product],inventory:[],locations:[]});
  const {action,clientId}=JSON.parse(options.body);
  if(action==='me')return Response.json({ok:true,user:{id:42,name:'Гуля',role:'employee'},
   assignments:[{location_id:'cafe',staff_role:'kitchen',can_accept_payments:true}],locations:[{id:'cafe',name:'UMMA'}]});
  if(action==='staffInbox'){
   await access;
   return Response.json({ok:true,clients:[client]});
  }
  if(action==='staffThread'||action==='staffRead'){
   assert.equal(clientId,client.id);
   if(action==='staffThread')return Response.json({ok:true,client,messages:[message]});
   client={...client,unread:0,last_unread_id:null};
  }
  return Response.json({ok:true,orders:[]});
 };
 for(const script of ['web-session','order-requests']){
  w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
 }
 w.ummaStaffAuth.save('a'.repeat(64));
 for(const script of ['web-operations','connect-media','connect-composer','connect-admin']){
  w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
 }
 const refreshInbox=async()=>{
  d.dispatchEvent(new w.Event('umma:connect-realtime'));
  await tick();
 };
 await tick();
 assert.equal(d.body.dataset.workspace,'pos');
 assert.ok(byId('counterMessagesTab').hidden);
 confirmAccess();
 await tick();
 assert.equal(byId('counterMessagesTab').hidden,false);
 assert.ok(d.querySelector('[data-web-tab="admin"]').hidden);
 d.querySelector('[data-pos-add="bread"]').click();
 client={...client,unread:1,last_id:'first',last_unread_id:'first'};
 await refreshInbox();
 assert.equal(byId('counterMessageAlert').hidden,false);
 assert.equal(byId('counterMessageAlertText').textContent,'Новое сообщение от клиента');
 assert.equal(byId('counterMessageBadge').textContent,'1');
 assert.deepEqual(spoken,['Внимание! Новое сообщение от клиента. Требует внимания.']);
 client={...client,last_id:'outgoing'};
 await refreshInbox();
 assert.equal(spoken.length,1);
 byId('counterMessageOpen').click();
 assert.ok(byId('counterMessageAlert').hidden);
 await tick();
 assert.equal(byId('webMessages').parentElement,byId('counterMessagesHost'));
 assert.equal(byId('webMessages').hidden,false);
 assert.ok(byId('webMessages').classList.contains('work-counter-thread'));
 const reply=d.querySelector('#webMessages textarea');
 assert.equal(d.activeElement,reply);
 assert.equal(reply.form.hidden,false);
 assert.match(d.querySelector('#webMessages .connect-thread').textContent,/Есть плов/);
 assert.ok(byId('counterMessageBadge').hidden);
 viewport.height=410;
 viewport.dispatchEvent(new w.Event('resize'));
 assert.equal(byId('webPos').style.getPropertyValue('--counter-chat-height'),'410px');
 d.querySelector('#webMessages .work-chat-back').click();
 assert.equal(byId('webMessages').classList.contains('work-counter-thread'),false);
 d.querySelector('[data-counter-view="sale"]').click();
 assert.match(byId('posTotal').textContent,/25/);
 assert.equal(byId('webPos').style.getPropertyValue('--counter-chat-height'),'');
 await refreshInbox();
 assert.ok(byId('counterMessageAlert').hidden);
 assert.ok(byId('counterMessageBadge').hidden);
 w.close();
}
console.log('PASS counter payment, customer display and authorized incoming message alerts.');

{
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html',pretendToBeVisual:true});
 const w=dom.window,d=w.document,byId=id=>d.getElementById(id);
 w.AbortSignal=AbortSignal;
 w.scrollTo=()=>{};
 w.ummaKitchen={open(){}};
 w.eval(readFileSync('js/cafe/web-session.js','utf8'));
 w.ummaStaffAuth.save('a'.repeat(64));
 let bill=null;
 let settlements=0,cancellations=0;
 const product={id:'dish',name_ru:'Плов',price_vnd:120000,sku:'UMMA-CAFE-PLOV'};
 w.fetch=async(url,options)=>{
  const request=JSON.parse(options?.body||'{}');
  const response={ok:true};
  if(url.endsWith('cafe-menu')||url.includes('cafe-guest-order?catalog'))response.products=[product];
  if(request.action==='me')Object.assign(response,{user:{id:1000000000001,name:'Cashier',role:'employee'},
   assignments:[{location_id:'cafe',staff_role:'cashier',can_accept_payments:true}],locations:[{id:'cafe',name:'UMMA'}]});
  if(request.action==='list')response.orders=bill?[bill]:[];
  if(url.endsWith('cafe-counter-edit')){
   assert.equal(request.orderId,bill.id);
   if(request.action==='load'){
    Object.assign(response,{revision:'1'.repeat(32),lines:bill.cafe_order_items});
   }else if(request.action==='save'){
    cancellations++;
    assert.deepEqual(request.changes,[{lineId:'original-dish',quantity:0}]);
    assert.deepEqual(request.additions,[]);
    bill={...bill,status:'cancelled',total_vnd:0,cafe_order_items:[]};
    Object.assign(response,{status:'cancelled',totalVnd:0});
   }
  }
  if(request.staffOrder){
   assert.ok(bill===null||bill.status==='cancelled');
   assert.equal(request.customerName,'Стол №3');
   assert.equal(request.paymentTiming,'later');
   assert.equal(request.paymentMethod,'cash');
   bill={id:cancellations?'new-table-bill':'table-bill',customer_name:'Стол №3',order_number:445,total_vnd:120000,order_type:'dine_in',location_id:'cafe',created_via:'staff',
    staffRole:'cashier',canAcceptPayments:true,payment_status:'pending',payment_method:'cash',payment_timing:'later',
    status:'ready',requires_prepayment:false,cafe_order_items:[{id:'original-dish',product_name_ru:'Плов',quantity:1,unit_price_vnd:120000}]};
   response.order={id:bill.id,orderNumber:bill.order_number,totalVnd:bill.total_vnd};
  }
  if(request.action==='addItems'){
   assert.equal(request.orderId,bill.id);
   assert.deepEqual(request.items,[{productId:'dish',quantity:1}]);
   bill.total_vnd+=120000;
   Object.assign(response,{orderId:bill.id,orderNumber:445,totalVnd:bill.total_vnd});
  }
  if(request.action==='settle'){
   settlements++;
   assert.equal(request.orderId,bill.id);
   assert.equal(request.expectedAmount,240000);
   assert.equal(request.changeGivenVnd,10000);
   bill.payment_status='paid';
   response.order={status:'ready'};
  }
  return new Response(JSON.stringify(response));
 };
 w.eval(readFileSync('js/cafe/order-requests.js','utf8'));
 w.eval(readFileSync('js/cafe/web-operations.js','utf8'));
 await tick();await tick();
 assert.equal(d.querySelectorAll('[data-counter-table]').length,6);
 const table=d.querySelector('[data-counter-table="3"]');
 table.click();
 d.querySelector('[data-pos-add="dish"]').click();
 byId('counterCheckout').click();
 await tick();await tick();
 assert.equal(table.hasAttribute('data-occupied'),true);
 byId('counterOrderEdit').showModal=function(){this.open=true;};
 byId('counterOrderEdit').close=function(){this.open=false;};
 byId('counterTableEdit').click();
 await tick();
 byId('counterOrderEditLines').querySelector('[data-edit-remove]').click();
 assert.equal(cancellations,0,'an empty draft can still receive dishes before confirmation');
 assert.equal(byId('counterOrderEditSave').textContent,'Отменить заказ');
 assert.equal(byId('counterOrderEditSave').disabled,false);
 byId('counterOrderEditForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await tick();await tick();
 assert.equal(cancellations,1);
 assert.equal(table.hasAttribute('data-occupied'),false);
 assert.equal(table.querySelector('small').textContent,'Свободен');
 assert.equal(byId('counterTableBill').hidden,true);
 assert.equal(byId('counterOrderEdit').open,false);
 for(const [message,amount] of [['Заказ отправлен',120000],['Дозаказ отправлен',240000]]){
  d.querySelector('[data-pos-add="dish"]').click();
  byId('counterCheckout').click();
  await tick();await tick();
  assert.ok(byId('counterTableStatus').textContent.includes(message));
  assert.equal(bill.total_vnd,amount);
  assert.equal(byId('counterPayment').hidden,true);
 }
 assert.equal(settlements,0);
 byId('counterTablePay').click();
 await tick();
 assert.equal(byId('counterPayment').hidden,false);
 assert.match(byId('counterPaymentSummary').textContent,/Стол 3.*240/);
 byId('posCash').value='250000';
 byId('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await tick();await tick();
 assert.equal(settlements,1);
 assert.equal(table.querySelector('small').textContent,'Свободен');
 w.close();
}
console.log('PASS counter table selection, one deferred bill, add-ons, cash settlement, empty order cancellation and table reuse.');

{
 // Actual staffed POS entrypoint: select configured combo, open the mobile basket,
 // select a table, add another item, then append to that same unpaid table bill.
 const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html?work=pos',pretendToBeVisual:true});
 const w=dom.window,d=w.document,byId=id=>d.getElementById(id);
 w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.ummaKitchen={open(){}};
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
 w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
 const drink=(id,name_ru,surchargeVnd)=>({id,productId:id,name_ru,unit:'ml',amount:500,portions:1,availablePortions:10,priceVnd:40000,surchargeVnd});
 const config={mode:'fixed',basePriceVnd:170000,fixed:[],extras:[],groups:[{id:'drink',kind:'drink',defaultId:'ayran',
  options:[drink('ayran','Айран',0),drink('compote','Компот',5000)]}]};
 const dishes=[{id:'combo',name_ru:'Тестовое комбо',sku:'UMMA-COMBO-TEST',price_vnd:170000,comboConfiguration:config},
  {id:'extra',name_ru:'Тестовая добавка',sku:'UMMA-CAFE-EXTRA',price_vnd:20000}];
 const comboSelection={choices:{drink:'compote'},extras:{}};
 let bill=null,created=0,amended=0,settled=0;
 w.fetch=async(url,o)=>{
  const request=JSON.parse(o?.body||'{}');const out={ok:true};
  if(url.includes('cafe-guest-order?catalog=1'))out.products=dishes.map(p=>({...p,available:10}));
  else if(url.endsWith('cafe-menu'))Object.assign(out,{products:dishes,inventory:[],inventoryControlEnabled:true});
  else if(request.action==='me')Object.assign(out,{user:{id:100,role:'employee',name:'QA cashier'},
    assignments:[{location_id:'qa-cafe',staff_role:'kitchen',can_accept_payments:true}],
    locations:[{id:'qa-cafe',name:'QA cafe',ready_stock_enabled:true}]});
  else if(request.action==='list')out.orders=bill?[bill]:[];
  else if(request.staffOrder){
   created++;
   assert.equal(request.customerName,'Стол №3');
   assert.equal(request.paymentTiming,'later');
   assert.equal(request.paymentMethod,'cash');
   assert.deepEqual(request.items,[{productId:'combo',quantity:1,comboSelection,expectedUnitPriceVnd:175000},
     {productId:'extra',quantity:1}]);
   bill={id:'table-combo-bill',order_number:102,location_id:'qa-cafe',order_type:'dine_in',customer_name:'Стол №3',
     status:'ready',created_via:'staff',staffRole:'kitchen',canAcceptPayments:true,payment_method:'cash',
     payment_status:'pending',payment_timing:'later',requires_prepayment:false,total_vnd:195000,
     cafe_order_items:[{id:'combo-original',product_name_ru:'Тестовое комбо',quantity:1,unit_price_vnd:175000,combo_components:[config.groups[0].options[1]]},
       {id:'extra-original',product_name_ru:'Тестовая добавка',quantity:1,unit_price_vnd:20000}]};
   out.order={id:bill.id,orderNumber:bill.order_number,totalVnd:bill.total_vnd};
  }else if(url.endsWith('cafe-counter-edit')){
   assert.equal(request.orderId,'table-combo-bill');
   assert.equal(bill.payment_status,'pending');
   if(request.action==='load')Object.assign(out,{revision:'1'.repeat(32),lines:bill.cafe_order_items,deliveryFee:0,discount:0});
   else if(request.action==='save'){
    assert.deepEqual(request.changes,[],'the existing combo must remain intact');
    assert.deepEqual(request.additions,[{productId:'extra',quantity:1,expectedUnitPriceVnd:20000}]);
    amended++;
    bill={...bill,total_vnd:215000,cafe_order_items:[...bill.cafe_order_items,
     {id:'extra-second',product_name_ru:'Тестовая добавка',quantity:1,unit_price_vnd:20000}]};
    out.totalVnd=bill.total_vnd;
   }
  }else if(request.action==='settle'){
   assert.equal(request.orderId,'table-combo-bill');
   assert.equal(request.expectedAmount,215000);
   settled++;
   bill={...bill,payment_status:'paid'};
   out.order={status:'ready',paymentStatus:'paid'};
  }
  return Response.json(out);
 };
 for(const script of ['web-session'])w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
 w.ummaStaffAuth.save('a'.repeat(64));
 for(const script of ['order-requests','combo-configurator','web-operations'])w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
 const comboCard=()=>d.querySelector('[data-pos-add="combo"]');
 const table=d.querySelector('[data-counter-table="3"]');
 await until(()=>comboCard()&&!byId('counterTableGrid').querySelector('button').disabled);
 comboCard().click();
 const dishDialog=byId('posDishDialog');
 assert.equal(dishDialog.open,true);
 dishDialog.querySelector('[data-combo-choice="drink"][value="compote"]').click();
 dishDialog.querySelector('[data-combo-submit]').click();
 byId('posCartJump').click();
 assert.equal(byId('counterSale').dataset.basket,'open');
 d.querySelector('[data-pos-service="dine_in"]').click();
 table.click();
 byId('posBackToProducts').click();
 assert.equal(byId('counterSale').dataset.basket,undefined,'mobile catalog opens from selected-table draft');
 assert.equal(table.getAttribute('aria-pressed'),'true');
 assert.match(byId('posCart').textContent,/Тестовое комбо/);
 assert.match(byId('posCart').textContent,/Компот/);
 d.querySelector('[data-pos-add="extra"]').click();
 byId('posCartJump').click();
 assert.match(byId('posTotal').textContent,/195[.\s]000/);
 assert.equal(created,0);
 byId('counterCheckout').click();
 await until(()=>created===1&&table.hasAttribute('data-occupied')&&!byId('counterTableAddProducts').disabled);
 assert.equal(settled,0);
 assert.equal(byId('counterTableAddProducts').hidden,false,'unpaid table offers an explicit add-only action');
 byId('counterTableAddProducts').click();
 const editor=byId('counterOrderEdit');
 await until(()=>editor.open&&!byId('counterOrderEditFields').hidden);
 assert.equal(editor.querySelector('[data-edit-remove="0"]'),null,'original combo cannot be removed in add-only mode');
 assert.match(editor.textContent,/Тестовое комбо/);
 const picker=byId('counterOrderEditProduct');
 picker.value='extra';picker.dispatchEvent(new w.Event('change',{bubbles:true}));
 byId('counterOrderEditAdd').click();
 dishDialog.querySelector('[data-pos-dish-submit]').click();
 assert.match(byId('counterOrderEditTotal').textContent,/215[.\s]000/);
 byId('counterOrderEditForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await until(()=>amended===1&&!editor.open&&/215[.\s]000/.test(table.textContent));
 assert.equal(created,1,'add-only must not create another order');
 assert.equal(settled,0);
 byId('counterTablePay').click();
 await until(()=>!byId('counterPayment').hidden&&!byId('posSubmit').disabled);
 assert.match(byId('counterPaymentSummary').textContent,/215[.\s]000/);
 byId('posCash').value='215000';
 byId('posForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await until(()=>settled===1&&byId('counterTableAddProducts').hidden);
 assert.equal(byId('counterPaymentEdit').hidden,true,'no add-only action after payment');
 assert.equal(created,1);assert.equal(amended,1);assert.equal(settled,1);
 w.close();
}
console.log('PASS counter combo/table draft, mobile catalog restore, same unpaid bill additions and paid guard.');
