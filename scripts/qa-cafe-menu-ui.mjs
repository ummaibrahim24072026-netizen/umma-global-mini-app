import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const html=readFileSync('index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const dom=new JSDOM(html,{url:'https://umma.example/',runScripts:'outside-only'}),w=dom.window,d=w.document;
const products=[
 {id:'plov',sku:'UMMA-CAFE-PLOV',name_ru:'Плов',name_en:'Plov',description_ru:'С бараниной',price_vnd:120000,weight_value:450,weight_unit:'g',image_url:'https://images.example/plov.jpg'},
 {id:'manti',sku:'QA-UNTRUSTED-PHOTO',name_ru:'Манты',description_vi:'Thịt cừu',price_vnd:150000,image_url:'javascript:alert(1)'},
 {id:'sold',name_ru:'Нет в наличии',price_vnd:1},
 {id:'hidden-plate-sku-0',sku:'UMMA-CAFE-SHASHLIK-LAMB-PLATE',name_ru:'QA counter only',price_vnd:12345},
 {id:'06d3b549-3479-4d74-a2bc-c94e5638c1d0',name_ru:'QA counter only without SKU',price_vnd:12345},
 {id:'hidden-plate-sku-1',sku:'UMMA-CAFE-LYULYA-PLATE',name_ru:'QA counter only',price_vnd:12345},
 {id:'ab7cd028-c756-46a8-8878-ae9e42b375fa',name_ru:'QA counter only without SKU',price_vnd:12345},
 {id:'hidden-plate-sku-2',sku:'UMMA-CAFE-GRILLED-CHICKEN-WINGS',name_ru:'QA counter only',price_vnd:12345},
 {id:'df44f4ea-6dcb-44a9-ac9c-da927ae0bb42',name_ru:'QA counter only without SKU',price_vnd:12345},
];
const inventory=products.map((p,i)=>({product_id:p.id,location_id:'cafe',quantity:i===2?0:2,reserved_quantity:0,is_available:true}));
w.fetch=async()=>({ok:true,json:async()=>({ok:true,products,inventory,inventoryControlEnabled:true,location:{id:'cafe',name:'UMMA'}})});
const search=query=>{if(d.getElementById('cafeMenuSearchPanel').hidden)d.getElementById('cafeSearchToggle').click();d.getElementById('cafeMenuSearch').value=query;d.getElementById('cafeMenuSearch').dispatchEvent(new w.Event('input'));};
try{
 w.Telegram={WebApp:{initDataUnsafe:{user:{id:123,first_name:'Ибрахим',last_name:'Умма'}}}};
 w.eval(readFileSync('js/cafe/cafe.js','utf8'));
 d.getElementById("cafePage").hidden=false;
 await w.ummaCafe.refreshMenu();
 assert.equal(d.getElementById('cafeCustomerName').value,'Ибрахим Умма','Telegram full name fills checkout');
 d.getElementById('cafeCustomerName').value='Имя для заказа';
 assert.equal(d.querySelectorAll('[data-product-card]').length,2);
 const previews=d.querySelectorAll('[data-dessert-preview]');
 assert.equal(previews.length,5,'five photo-only desserts appear');
 for(const card of previews){
  assert.ok(['Пломбир','Медовик','Красный бархат','Шоколад','Наполеон'].includes(card.textContent),'approved dessert names');
  assert.equal(card.querySelector('.cafe-product-price'),null,'no price placeholders');
  assert.equal(card.querySelector('button'),null,'not purchasable');
  assert.ok(card.querySelector('img').src.includes('assets/cafe/dessert-'));
 }
 d.querySelector('[data-menu-category="desserts"]').click();
 assert.equal(d.querySelectorAll('[data-dessert-preview]').length,5);
 assert.equal(d.querySelectorAll('[data-product-card]').length,0);
 d.querySelector('[data-menu-category="all"]').click();

 assert.equal(d.querySelectorAll('[data-product-card] .cafe-product-photo').length,1,'unsafe URL omitted');
 assert.equal(d.querySelectorAll('[data-product-card] .cafe-halal-badge').length,2,'one halal badge per product, including missing photo');
 assert.ok(d.querySelector('[data-product-card="manti"]').classList.contains('cafe-product-no-photo'));
 assert.equal(d.querySelector('.cafe-halal-badge').getAttribute('aria-label'),'Халяль');
 assert.equal(d.querySelector('.cafe-product-photo').alt,'Плов');
 assert.equal(d.querySelector('[data-product-card="plov"] .cafe-product-weight').textContent,'≈ 450 г');
 const disclosure=d.querySelector('[data-product-card="plov"] .cafe-product-description');
 assert.ok(disclosure);assert.equal(disclosure.open,false,'description initially collapsed');
 assert.equal(d.querySelector('[data-product-card="manti"] .cafe-product-description'),null,'no empty disclosure');
 disclosure.querySelector('summary').click();assert.equal(disclosure.open,true,'description opens on tap');
 assert.equal(disclosure.querySelector('p').textContent,'С бараниной');
 d.querySelector('[data-add-product="plov"]').click();
 assert.equal(disclosure.open,true,'quantity changes preserve expanded description');
 disclosure.querySelector('summary').click();assert.equal(disclosure.open,false,'second tap collapses');
 assert.match(d.getElementById('cafeCartTotal').textContent,/120/);
 assert.equal(d.getElementById('cafeCustomerName').value,'Имя для заказа','manual name survives cart changes');
 assert.equal(d.getElementById('cafeStickyOrder').hidden,false);
 const footer=d.getElementById('cafeStickyGoToOrder'),page=d.getElementById('cafePage');
 page.scrollTop=420;footer.click();assert.ok(page.classList.contains('is-checkout-open'));assert.equal(page.scrollTop,0);assert.equal(footer.textContent,'Оформить заказ');
 d.getElementById('cafeCheckoutBack').click();assert.equal(page.scrollTop,420,'return restores menu position');assert.equal(d.getElementById('cafeCustomerName').value,'Имя для заказа');
 w.eval(readFileSync('js/core/navigation.js','utf8'));footer.click();assert.equal(w.ummaNavigation.back(),true);assert.equal(w.ummaCafe.isCheckoutOpen(),false,'native Back returns to menu first');

 search('THỊT');assert.equal(d.querySelectorAll('[data-product-card]').length,1);assert.ok(d.querySelector('[data-product-card="manti"]'));
 search('бараниной');assert.equal(d.querySelector('.cafe-product-description').open,false,'filtered cards start collapsed');assert.equal(d.querySelectorAll('[data-product-card]').length,1);
 assert.equal(d.querySelector('.cafe-card-quantity strong').textContent,'1','quantity survives filtering');
 d.querySelector('[data-add-product="plov"]').click();d.querySelector('[data-add-product="plov"]').click();
 assert.equal(d.querySelector('.cafe-card-quantity strong').textContent,'2','stock limit preserved');
 search('<script>');assert.equal(d.querySelectorAll('[data-product-card]').length,0);assert.match(d.getElementById('cafeProducts').textContent,/Ничего не найдено/);
 assert.match(d.getElementById('cafeMenuCount').textContent,/0 из 7/);
 d.getElementById('cafeMenuSearchClear').click();assert.equal(d.querySelectorAll('[data-product-card]').length,2);assert.equal(d.activeElement.id,'cafeMenuSearch');
 const photo=d.querySelector('.cafe-product-photo');assert.ok(photo.closest('.cafe-product-media'));photo.dispatchEvent(new w.Event('error'));assert.equal(photo.hidden,true);assert.ok(photo.closest('.cafe-product').classList.contains('cafe-product-no-photo'));assert.equal(photo.closest(".cafe-product-media").hidden,true,"failed photo collapses its frame");
 d.querySelector('[data-product-card="plov"] [data-cart-change="-1"]').click();d.querySelector('[data-product-card="plov"] [data-cart-change="-1"]').click();
 assert.equal(d.getElementById('cafeStickyOrder').hidden,true);assert.equal(d.getElementById('cafeOrderForm').hidden,true);
 // Exercise category/search intersection with distinct dishes and ambiguous names.
 const extra=[
  ['soup','SHURPA','Шурпа'],['chicken','CHICKEN-LEG-SALAD','Куриный окорочок с салатом'],
  ['qa-drumsticks','GRILLED-DRUMSTICKS-4','QA шашлык из голени'],
   ['qa-wings','GRILLED-WINGS-4-PLATE','QA крылышки 4 шт'],
   ['qa-pirzola','GRILLED-CHICKEN-PIRZOLA-4','QA пирзола'],
  ['qa-wings-umma','GRILLED-WINGS-UMMA-16','QA counter-only wings'],
  ['e8db66e6-fd7b-4ac7-b448-8267dcaa19c4','QA-NO-SKU','QA counter-only wing ID'],
  ['salad','CRUNCHY-SALAD','Салат Хрустящий'],['bread','FLATBREAD','Лепёшка'],
  ['dessert','CROISSANT','Круассан'],['tea','GREEN-TEA-900','Чай зелёный'],['sauce','ADJIKA','Аджика']
 ];
 for(const [id,sku,name_ru] of extra){products.push({id,sku:'UMMA-CAFE-'+sku,name_ru,price_vnd:50000,...(id==='tea'?{weight_value:900,weight_unit:'ml'}:{})});inventory.push({product_id:id,location_id:'cafe',quantity:2,is_available:true});}
 await w.ummaCafe.refreshMenu();
 assert.equal(d.querySelector('[data-product-card="tea"] .cafe-product-weight').textContent,'900 мл','drink volume stays exact');
 const category=id=>d.querySelector('[data-menu-category="'+id+'"]');
 assert.equal(d.querySelectorAll('.cafe-category-heading').length,9,'all sections grouped; unknown SKU stays visible');
 assert.equal(d.querySelector('.cafe-category-heading').textContent,'Супы1');
 assert.equal(category('all').getAttribute('aria-pressed'),'true');
 assert.ok(category('desserts'),'desserts separate from savoury bakery');
 category('grill').click();
 assert.deepEqual([...d.querySelectorAll('[data-product-card]')].map(card=>card.dataset.productCard),['qa-drumsticks','qa-wings','qa-pirzola']);
 assert.match(category('grill').textContent,/Шашлык/);
 category('mains').click();
 assert.equal(d.querySelectorAll('[data-product-card]').length,2);
 assert.ok(d.querySelector('[data-product-card="chicken"]'),'chicken with salad remains a main');
 assert.equal(category('mains').getAttribute('aria-pressed'),'true');
 assert.equal(d.activeElement,category('mains'),'focus survives rerender');
 d.querySelector('[data-add-product="plov"]').click();
 category('salads').click();
 assert.equal(d.querySelectorAll('[data-product-card]').length,1);
 search('Плов');assert.equal(d.querySelectorAll('[data-product-card]').length,0,'search intersects selected category');
 assert.equal(d.getElementById('cafeMenuReset').hidden,false);
 d.getElementById('cafeMenuReset').click();
 assert.equal(d.querySelectorAll('[data-product-card]').length,12);
 assert.equal(category('all').getAttribute('aria-pressed'),'true');
 assert.equal(d.getElementById('cafeMenuSearch').value,'');
 assert.equal(d.querySelector('[data-product-card="plov"] .cafe-card-quantity strong').textContent,'1','cart survives category reset');
 category('soups').click();inventory.find(row=>row.product_id==='soup').quantity=0;
 await w.ummaCafe.refreshMenu();
 assert.equal(category('soups'),null,'unavailable section omitted');
 assert.equal(category('all').getAttribute('aria-pressed'),'true','vanished section resets after stock refresh');
 // Header buttons and checkout must share one mode, including submission and reset.
 const modeButton=mode=>d.querySelector('[data-order-mode="'+mode+'"]');
 const orderType=d.getElementById('cafeOrderType'),address=d.getElementById('cafeDeliveryAddress');
 assert.equal(modeButton('pickup').getAttribute('aria-pressed'),'true');
 modeButton('delivery').click();assert.equal(orderType.value,'delivery');
 assert.equal(address.required,false);assert.equal(d.getElementById('cafeAddressLabel').hidden,false);
 assert.match(d.querySelector('#cafePaymentMethod option[value="cash"]').textContent,/курьеру/);
 orderType.value='dine_in';orderType.dispatchEvent(new w.Event('change'));
 assert.equal(modeButton('dine_in').getAttribute('aria-pressed'),'true','checkout updates header');
 assert.equal(address.required,false);assert.equal(d.getElementById('cafeAddressLabel').hidden,true);
 d.getElementById('cafeOrderForm').reset();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(modeButton('pickup').getAttribute('aria-pressed'),'true','form reset updates header');
 w.Telegram={WebApp:{initData:'isolated-qa-only',initDataUnsafe:{user:{id:123,first_name:'Ибрахим',last_name:'Умма'}}}};
 const submitted=[];
 let releaseOrder;
 w.ummaCafeRequests={request:async(url,payload)=>{
  submitted.push(payload);
  await new Promise(resolve=>{releaseOrder=resolve;});
  return {ok:true,json:async()=>({ok:true,order:{id:'qa-order',orderNumber:1,totalVnd:50000},staffNotified:1})};
 }};
 for(const [mode,id] of [['delivery','tea'],['pickup','bread'],['dine_in','chicken']]){
  w.Telegram.WebApp.initDataUnsafe.user=mode==='pickup'?{id:777}:{id:123,first_name:'Ибрахим',last_name:'Умма'};
  d.getElementById('cafeCustomerName').value=mode==='dine_in'?'Гость':'';
  if(mode==='dine_in')d.getElementById('cafeTable').value='2';
  modeButton(mode).click();
  d.querySelector('[data-add-product="'+id+'"]').click();
  assert.equal(orderType.value,mode,'adding food preserves header choice');
  footer.click();assert.ok(w.ummaCafe.isCheckoutOpen());
  if(mode==='delivery'){
   const before=submitted.length;
   footer.click();
   assert.equal(submitted.length,before,'missing delivery address blocks submission');
   address.value='QA address';
   d.getElementById('cafeOrderForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
   assert.equal(submitted.length,before,'typed address cannot bypass delivery zone verification');
   w.ummaDeliveryLocation={availability:()=> 'available',hasPoint:()=>true,getAddress:details=>details+'\nТочка доставки: 12.24,109.19',reset(){delete w.ummaDeliveryLocation;}};
   d.dispatchEvent(new w.Event('umma:delivery-location-change'));
   footer.click();
   assert.equal(submitted.length,before,'a delivery requires a contact phone');
   d.getElementById('cafeCustomerPhone').value='+84912345678';
  }
  if(mode==='dine_in'){
   d.getElementById('cafeTable').value='';
   const before=submitted.length;footer.click();
   assert.equal(submitted.length,before,'table is required before sending dine-in order');
   assert.match(d.getElementById('cafeOrderResult').textContent,/номер стола/);
   d.getElementById('cafeTable').value='6';
  }
  footer.click();footer.click();assert.equal(footer.disabled,true,'single order submission locks footer');
  const draft=d.getElementById('cafeCartTotal').textContent;
  assert.equal(d.getElementById('cafeCustomerNote').disabled,true,'draft fields locked during request');
  d.querySelector('#cafeCartItems [data-cart-change="1"]').click();
  modeButton('pickup').click();
  assert.equal(orderType.value,mode,'mode cannot change while submitting');
  assert.equal(d.getElementById('cafeCartTotal').textContent,draft,'quantity cannot change while submitting');
  releaseOrder();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(submitted.at(-1).orderType,mode,'selected mode reaches actual order handler payload');
  assert.equal(submitted.at(-1).customerName,mode==='pickup'?'Telegram ID: 777':mode==='dine_in'?'Гость':'Ибрахим Умма');
  assert.equal(submitted.at(-1).customerPhone,mode==='delivery'?'+84912345678':'');
  assert.equal(d.getElementById('cafeCustomerName').value,mode==='pickup'?'Telegram ID: 777':'Ибрахим Умма','name restored after order reset');
  assert.equal(submitted.at(-1).paymentTiming,mode==='delivery'?'on_delivery':'now');
  assert.equal(modeButton('pickup').getAttribute('aria-pressed'),'true','successful order resets selection');
  assert.equal(address.required,false);assert.equal(d.getElementById('cafeStickyOrder').hidden,true,'success removes submit footer');
  assert.equal(d.getElementById('cafeOrderResult').dataset.state,'success');
  assert.equal(d.getElementById('cafeResultActions').hidden,false);
  assert.equal(d.getElementById('cafeEmptyOrder').hidden,true,'success does not show empty-cart warning');
  assert.equal(d.getElementById('cafeCustomerNote').disabled,false,'fields restored after request');
  if(mode==='dine_in')assert.match(submitted.at(-1).customerNote,/Стол №6/,'table reaches kitchen comment');
  d.getElementById('cafeResultMenu').click();
 }
 assert.equal(submitted.length,3,'isolated orders only; no live endpoint called');
 search('невозможное название');assert.equal(d.getElementById('cafeSearchToggle').getAttribute('aria-expanded'),'true');
 d.getElementById('cafeSearchToggle').click();assert.equal(d.getElementById('cafeMenuSearchPanel').hidden,true);assert.equal(d.getElementById('cafeMenuSearch').value,'');assert.ok(d.querySelector('[data-add-product="bread"]'),'closing search restores the menu');
 // Empty checkout and failed request stay recoverable without losing the draft.
 d.querySelector('[data-add-product="bread"]').click();footer.click();
 assert.equal(d.getElementById('cafeOrderResult').hidden,true,'old success cleared for new draft');
 d.querySelector('#cafeCartItems [data-cart-change="-1"]').click();
 assert.equal(d.getElementById('cafeEmptyOrder').hidden,false);
 d.getElementById('cafeEmptyOrderBack').click();assert.equal(w.ummaCafe.isCheckoutOpen(),false);
 d.querySelector('[data-add-product="bread"]').click();footer.click();
 w.ummaCafeRequests.request=async()=>{throw new w.Error('Сеть недоступна');};
 const failedTotal=d.getElementById('cafeCartTotal').textContent;footer.click();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(d.getElementById('cafeOrderResult').dataset.state,'error');
 assert.match(d.getElementById('cafeOrderResult').textContent,/Сеть недоступна/);
 assert.equal(d.getElementById('cafeCartTotal').textContent,failedTotal,'failure preserves cart');
 assert.equal(footer.disabled,false,'failure re-enables retry');
 assert.equal(d.getElementById('cafeCustomerNote').disabled,false);
 d.querySelector('#cafeCartItems [data-cart-change="-1"]').click();
 d.getElementById('cafeEmptyOrderBack').click();
 products.push({id:'baklava',sku:'UMMA-CAFE-BAKLAVA-ALMOND',name_ru:'Пахлава с миндалем',price_vnd:null,catalog_preview:true});
 await w.ummaCafe.refreshMenu();
 const previewCard=d.querySelector('[data-product-card="baklava"]');
 assert.ok(previewCard,'preview without stock appears');assert.match(previewCard.textContent,/Цена уточняется/);
 assert.equal(previewCard.querySelector('[data-add-product]'),null,'no purchase button before price');
 assert.ok(d.querySelector('[data-menu-category="desserts"]'),'baklava in desserts');
 const forged=d.createElement('button');forged.setAttribute('data-add-product','baklava');d.body.append(forged);forged.click();
 assert.equal(d.getElementById('cafeStickyOrder').hidden,true,'forged preview click cannot create cart line');
 products.at(-1).catalog_preview=false;products.at(-1).price_vnd=50000;
 inventory.push({product_id:'baklava',location_id:'cafe',quantity:2,is_available:true});await w.ummaCafe.refreshMenu();
 assert.ok(d.querySelector('[data-product-card="baklava"] [data-add-product]'),'priced and stocked item becomes purchasable');

 console.log('PASS menu: collapsed descriptions open/close, empty text omitted; Telegram name/ID fallback, manual name and optional phone; header/checkout mode sync, address validation and three order payloads; grouped categories, search intersection, focus, stock refresh, cart preservation; multilingual search, no results/reset/focus, cart survives filtering, stock limits, photo URL safety and failed-image fallback');
}finally{w.close();}
