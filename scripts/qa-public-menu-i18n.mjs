import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const html=readFileSync(new URL('../menu/index.html',import.meta.url),'utf8'),languageScript=readFileSync(new URL('../js/cafe/public-menu-i18n.js',import.meta.url),'utf8');
const products=[{id:'def936dc-6c57-4b06-ac32-cdf6a736c238',sku:'UMMA-CAFE-SHURPA',name_ru:'Шурпа с бараниной',name_en:'Lamb Shurpa Soup',name_vi:'Súp Shurpa thịt cừu',description_ru:'Наваристая шурпа с бараниной и овощами. Порция — приблизительно 650 г.',description_en:'Hearty shurpa soup with lamb and vegetables. Approx. 650 g per serving.',description_vi:'Súp shurpa đậm đà với thịt cừu và rau củ. Khẩu phần khoảng 650 g.',price_vnd:90000,weight_value:650,weight_unit:'g'}, {id:'a3',sku:'UMMA-CAFE-DESSERT-HONEY',name_ru:'Медовик',name_en:'Honey cake',name_vi:'Bánh mật ong',description_ru:'Медовый торт с прослойками крема. Одна порция.',description_en:'Honey cake layered with cream. One portion.',description_vi:'Bánh mật ong nhiều lớp kem. Một phần.',price_vnd:40000}];
const mixedCatalog=[
 ['drink','AYRAN-500'], ['samsa-pumpkin','SAMSA-PUMPKIN'], ['salad','SALAD'],
 ['half-plov','PLOV-HALF'], ['syrniki','BREAKFAST-SYRNIKI'], ['sauce','ADJIKA'], ['samsa-chicken','SAMSA-CHICKEN'],
 ['plov','PLOV'], ['ugro','UGRO-NOODLE-SOUP'], ['wings','GRILLED-CHICKEN-WINGS'], ['qa-wings-umma','GRILLED-WINGS-UMMA-16'],
 ['other','BREAKFAST-MENEMEN']
].map(([id,sku])=>({id,sku:'UMMA-CAFE-'+sku,name_ru:id,price_vnd:50000}));
mixedCatalog.push({id:'extra-lamb-fixture',sku:'UMMA-CAFE-SHURPA-EXTRA-LAMB',name_ru:'Добавка к шурпе — мясо ягнёнка',price_vnd:30000},{id:'6026b30e-040b-4999-a07f-a8dfde30ac54',name_ru:'Добавка к шурпе — мясо ягнёнка',price_vnd:30000});
mixedCatalog.push({id:'3ff41d23-5245-44e7-89e0-6b728b1302fe',name_ru:'Шурпа с мясом ягнёнка (½ порции)',price_vnd:45000});

mixedCatalog.push({id:'hidden-plate-sku-0',sku:'UMMA-CAFE-SHASHLIK-LAMB-PLATE',name_ru:'QA counter only',price_vnd:12345},{id:'06d3b549-3479-4d74-a2bc-c94e5638c1d0',name_ru:'QA counter only without SKU',price_vnd:12345});
mixedCatalog.push({id:'hidden-plate-sku-1',sku:'UMMA-CAFE-LYULYA-PLATE',name_ru:'QA counter only',price_vnd:12345},{id:'ab7cd028-c756-46a8-8878-ae9e42b375fa',name_ru:'QA counter only without SKU',price_vnd:12345});
mixedCatalog.push({id:'e8db66e6-fd7b-4ac7-b448-8267dcaa19c4',name_ru:'QA counter only without SKU',price_vnd:12345});
mixedCatalog.push({id:'wing-plate-sku',sku:'UMMA-CAFE-GRILLED-WINGS-4-PLATE',name_ru:'Куриные крылышки на мангале (4 шт.)',price_vnd:120000},{id:'54b97511-2ac5-4a28-98c7-637860b133f1',name_ru:'Куриные крылышки на мангале (4 шт.)',price_vnd:120000});
let networkCalls=0;
const dom=new JSDOM(html,{url:'https://example.com/menu/?point=partner-01',runScripts:'dangerously',beforeParse(w){w.localStorage.setItem('umma-menu-language','ru');w.eval(languageScript);w.eval(readFileSync(new URL('../js/cafe/product-photo.js',import.meta.url),'utf8'));w.eval(readFileSync(new URL('../js/cafe/public-menu-extras.js',import.meta.url),'utf8'));w.AbortSignal=AbortSignal;w.HTMLElement.prototype.scrollIntoView=function(){};w.HTMLDialogElement.prototype.show=w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.fetch=async url=>{networkCalls++;return {ok:true,json:async()=>({ok:true,products:[...mixedCatalog,...products.toReversed()],locations:[{id:'e22788bd-4734-4b3a-911e-ba103d52617a',name:'HALAL UMMA',address:'15 Nguyễn Biểu, Nha Trang'}]})};};}});
const w=dom.window,d=w.document;await new Promise(r=>setTimeout(r,10));
assert.equal(d.getElementById('menuLanguage').options.length,12);
const cardOrder=()=>[...d.querySelectorAll('[data-card]')].map(card=>card.dataset.card);
const fullOrder=['other',products[0].id,'ugro','plov','wings','wing-plate-sku','54b97511-2ac5-4a28-98c7-637860b133f1','salad','samsa-chicken','samsa-pumpkin',products[1].id,'drink','sauce'];
assert.deepEqual([...d.querySelectorAll('#categories [data-category]')].map(button=>button.dataset.category),
 ['all','breakfast','soups','mains','grill','salads','bakery','desserts','drinks','sauces']);
assert.deepEqual(cardOrder(),fullOrder,'the full menu follows the visible category order');
for(const [category,expected] of [
 ['soups',[products[0].id,'ugro']], ['mains',['plov']], ['grill',['wings','wing-plate-sku','54b97511-2ac5-4a28-98c7-637860b133f1']],
 ['bakery',['samsa-chicken','samsa-pumpkin']], ['all',fullOrder]
]){
 d.querySelector('[data-category="'+category+'"]').click();
 assert.deepEqual(cardOrder(),expected);
}

const googleReview=d.getElementById('googleReviewLink');
const reviewPrompt=d.querySelector('#cafePage > #cafeReviewPrompt');
const reviewFooter=d.querySelector('.menu-footer #cafeReviewFooter');
assert.equal(reviewPrompt.hidden,true,'first visit shows the footer link without an order prompt');
assert.equal(reviewFooter.href,googleReview.href);
assert.equal(reviewFooter.target,'_blank');
assert.ok(reviewPrompt.compareDocumentPosition(d.getElementById('menuHeading')) & w.Node.DOCUMENT_POSITION_FOLLOWING);
assert.equal(reviewPrompt.href,googleReview.href);
assert.equal(reviewPrompt.target,'_blank');
assert.ok(reviewPrompt.relList.contains('noopener'));
assert.equal(googleReview.href,'https://search.google.com/local/writereview?placeid=ChIJ_frwDBpncDERwN-JH5kp4OY');
assert.equal(googleReview.target,'_blank');
assert.equal(googleReview.textContent,'Оставить отзыв в Google Maps');
assert.match(d.querySelector('img.cafe-product-photo').src,/logo\/assets\/menu\/shurpa-white-v2.webp$/);
d.querySelector('[data-id="'+products[0].id+'"][data-change="1"]').click();d.getElementById('openCart').click();d.getElementById('tableNumber').value='3';
const prices=new Map();
for(const code of ['ru','en','vi','ko','zh','de','fr','th','ms','id','ar','pt']){
 const selector=d.getElementById('menuLanguage');selector.value=code;selector.dispatchEvent(new w.Event('change'));
 assert.equal(d.documentElement.lang,code);assert.equal(d.documentElement.dir,code==='ar'?'rtl':'ltr');assert.equal(w.localStorage.getItem('umma-menu-language'),code);assert.equal(d.getElementById('customerName'),null);assert.equal(d.getElementById('customerPhone'),null);assert.equal(d.getElementById('tableNumber').value,'3');assert.equal(d.getElementById('checkout').open,true);assert.equal(d.getElementById('cartCount').textContent,w.ummaMenuI18n.number(1));assert.equal(d.getElementById('pickupAddress').textContent,'15 Nguyễn Biểu, Nha Trang');assert.equal(d.getElementById('deliveryFields').hidden,true);prices.set(code,d.getElementById('cartTotal').textContent);
 for(const key of ['Наше меню','Супы','Корзина','Оформить заказ','Перейти к оплате','Оплата заказа','Ожидаем подтверждение оплаты','Описание','С собой','В кафе','Вернуться в корзину','Получение','Оплата','Далее','Назад','Выбрать язык','Следующая партия: {count} · {time}']){const value=w.ummaMenuI18n.t(key);assert.ok(value);if(code!=='ru')assert.ok(!/[А-Яа-яЁё]/.test(value),`${code}: untranslated ${key}`);}
 for(const p of products)for(const field of ['name','description']){const text=w.ummaMenuI18n.field(p,field);assert.ok(text);if(code!=='ru')assert.ok(!/[А-Яа-яЁё]/.test(text),`${code}: untranslated ${field} ${p.sku}`);}
 assert.equal(d.getElementById('submit').textContent,w.ummaMenuI18n.t('Перейти к оплате'));
 assert.equal(googleReview.textContent,w.ummaMenuI18n.t('Оставить отзыв в Google Maps'));
 assert.equal(reviewFooter.textContent.trim(),googleReview.textContent);
 for(const label of reviewPrompt.querySelectorAll('[data-i18n]')){
  assert.equal(label.textContent,w.ummaMenuI18n.t(label.dataset.i18n));
  if(code!=='ru')assert.doesNotMatch(label.textContent,/[А-Яа-яЁё]/);
 }
 if(code!=='ru')assert.doesNotMatch(googleReview.textContent,/[А-Яа-яЁё]/);
 if(code==='vi')assert.equal(googleReview.textContent,'Viết đánh giá trên Google Maps');
}
assert.equal(networkCalls,2,'language changes must not fetch translations or send customer data');
w.ummaMenuI18n.setLanguage('ar');d.getElementById('closeCart').click();d.getElementById('searchToggle').click();d.getElementById('search').value='شوربا';d.getElementById('search').dispatchEvent(new w.Event('input'));assert.equal(d.querySelectorAll('[data-card]').length,1);assert.equal(d.querySelector('[data-card]').dataset.card,products[0].id);assert.equal(d.getElementById('cartCount').textContent,w.ummaMenuI18n.number(1));
const saved=w.localStorage.getItem('umma-menu-language');const clean=new JSDOM('',{url:'https://example.com/',runScripts:'outside-only'});clean.window.localStorage.setItem('umma-menu-language',saved);clean.window.eval(languageScript);w.eval(readFileSync(new URL('../js/cafe/public-menu-extras.js',import.meta.url),'utf8'));assert.equal(clean.window.ummaMenuI18n.language,'ar');clean.window.close();dom.window.close();console.log('PASS 12 public-menu languages: UI/dish descriptions, live selector, RTL, localized money, saved preference, translated search, address/cart/form preservation and no translation requests.');

const savedOrder={orderNumber:1,totalVnd:90000,orderType:'pickup',paymentStatus:'paid'};
const guests=[
  {status:'ready',hidden:true},
  {status:'completed',hidden:false},
  {status:'cancelled',deliveryStatus:'delivered',hidden:true},
  {status:'ready',orderType:'delivery',deliveryStatus:'delivered',hidden:false},
  {status:'completed',paymentStatus:'refunded',hidden:true}
];
for(const {hidden,...order} of guests){
 const guest=new JSDOM(html,{url:'https://example.com/menu/',runScripts:'dangerously',beforeParse(window){
  window.localStorage.setItem('umma-menu-receipts',JSON.stringify([{...savedOrder,...order}]));
  window.eval(languageScript);
  window.eval(readFileSync(new URL('../js/cafe/public-menu-extras.js',import.meta.url),'utf8'));
  window.AbortSignal=AbortSignal;
  window.fetch=async()=>({ok:true,json:async()=>({ok:true,products:[]})});
 }});
 const prompt=guest.window.document.getElementById('cafeReviewPrompt');
 assert.equal(prompt.hidden,hidden,JSON.stringify(order));
 if(order.status==='ready'&&!order.deliveryStatus){
  guest.window.eval('lastOrder.status="completed"; receiptUpdated(lastOrder);');
  assert.equal(prompt.hidden,false,'a previous order can be confirmed by polling after the guest returns');
 }
 await new Promise(resolve=>setTimeout(resolve,0));
 guest.window.close();
}
console.log('PASS cafe review prompt: first visit, restored and refreshed receipts, delivery, cancelled orders and refunds.');
