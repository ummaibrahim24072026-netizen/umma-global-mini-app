import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const read = path => readFileSync(path,'utf8');
const tick = () => new Promise(resolve=>setTimeout(resolve,30));
const id = 'cda90c06-54ac-4eaf-9fc3-833f85404d66';
const secondComboId = 'fcfba633-4e86-43ce-b6a4-1e885a809152';
const dishId = '44444444-4444-4444-8444-444444444444';
const drinkId = '55555555-5555-4555-8555-555555555555';
const thirdId = '66666666-6666-4666-8666-666666666666';
const sauceId = '99999999-9999-4999-8999-999999999999';
const breadId = '88888888-8888-4888-8888-888888888888';
const beefMantiId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const pumpkinMantiId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const option = (id,productId,name,amount,unit,priceVnd,surchargeVnd=0,availablePortions=10) =>
 ({id,productId,name_ru:name,name_en:name,name_vi:name,amount,unit,priceVnd,surchargeVnd,portions:1,availablePortions});
const dish = {id:dishId,sku:'UMMA-CAFE-PLOV',name_ru:'Плов',name_en:'Plov',name_vi:'Cơm plov',price_vnd:60000,stockManaged:true,available:10};
const drinks = [
 {id:drinkId,image_url:'assets/regular.webp'},
 {id:thirdId,image_url:'assets/large.webp'},
];
const combo = {id,sku:'UMMA-COMBO-'+id,name_ru:'COMBO №1',name_en:'COMBO №1',name_vi:'COMBO №1',price_vnd:80000,stockManaged:true,image_url:'assets/combo.webp',
 comboConfiguration:{mode:'fixed',basePriceVnd:80000,recommendations:[dishId],
  fixed:[
   {...option('plov',dishId,'Плов',150,'g',45000),hidePhoto:true},
   {...option('manti',beefMantiId,'Манты с говядиной',200,'g',0),pieceCount:2},
   option('base-sauce',sauceId,'Соус',1,'pcs',0),
   option('base-kulcha',breadId,'Кульча',100,'g',15000)
  ],
  groups:[{id:'drink',kind:'drink',defaultId:'ayran-500',options:[
   option('ayran-500',drinkId,'Айран турецкий классический',500,'ml',30000),option('large',thirdId,'Айран с зеленью',500,'ml',40000,10000),
   option('sold-out','77777777-7777-4777-8777-777777777777','Компот',500,'ml',40000,10000,0),
  ]}],
  extras:[
   {...option('sauce',sauceId,'Соус',1,'pcs',10000,10000),repeatable:true},
   {...option('kulcha-100',breadId,'Кульча',100,'g',15000,15000),repeatable:true},
   option('extra-drink',drinkId,'Дополнительный айран',300,'ml',30000,30000),
   option('bread-220',breadId,'Лепёшка',220,'g',25000,25000),
   option('different-dish',dishId,'Лишнее блюдо',450,'g',60000,60000)
  ]}};
const secondCombo = {...combo,id:secondComboId,sku:'UMMA-COMBO-'+secondComboId,
 name_ru:'Восточное застолье',name_en:'Eastern Feast',name_vi:'Tiệc Phương Đông',
 comboConfiguration:{...combo.comboConfiguration,
  fixed:[
   {...option('plov',dishId,'Плов с ягнёнком (150 г риса и 25 г мяса)',175,'g',60000),photoUrl:'assets/old-plov-and-salad.webp'},
   {...option('fresh-salad',breadId,'Салат Ачичук (тонко нарезанные свежие овощи)',200,'g',50000),photoUrl:'assets/salad.webp'},
  ],
  groups:[
   {id:'samsa',kind:'filling',defaultId:'beef',options:[
    {...option('beef',dishId,'Самса с говядиной',150,'g',70000),approximateWeight:true,photoUrl:'assets/samsa.webp'}
   ]},
   {id:'manti',kind:'filling',defaultId:'beef',options:[
    {...option('beef',beefMantiId,'Манты с говядиной (на пару, по 100 г)',200,'g',80000),pieceCount:2,photoUrl:'assets/separate-beef-manti.webp'},
    {...option('pumpkin',pumpkinMantiId,'Манты с тыквой (на пару, по 100 г)',200,'g',80000),pieceCount:2,photoUrl:'assets/separate-pumpkin-manti.webp'},
   ]},
   {...combo.comboConfiguration.groups[0],defaultId:'regular',options:[
    {...option('regular',drinkId,'Чёрный чай с лимоном',900,'ml',50000),photoUrl:'assets/black-tea.webp'},
    {...option('large',thirdId,'Зелёный чай',900,'ml',50000),photoUrl:'assets/green-tea.webp'}
   ]}
  ]
 }};
const calls = [];
let catalogAttempts = 0, retryCatalog;
const dom = new JSDOM(read('menu/index.html'),{url:'https://qa.invalid/menu/',runScripts:'dangerously',pretendToBeVisual:true,
 beforeParse(window){
  window.AbortSignal=AbortSignal;
  window.ummaMenuAudience={start(){}};
  const setTimeout=window.setTimeout.bind(window);
  window.setTimeout=(callback,delay,...args)=>{
   if(callback.name===''&&delay===5000&&catalogAttempts===1){
    retryCatalog=callback;
    return 0;
   }
   return setTimeout(callback,delay,...args);
  };
  window.localStorage.setItem('umma-menu-language','ru');
  window.HTMLDialogElement.prototype.show=window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  for(const path of ['js/cafe/public-menu-i18n.js','js/cafe/public-menu-extras.js','js/cafe/product-photo.js','js/cafe/combo-configurator.js'])window.eval(read(path));
  window.fetch=async (url,request)=>{
   if(url.endsWith('?catalog=1')&&++catalogAttempts===1)return new Response(null,{status:503});
   if(!request?.body)return new Response(JSON.stringify({ok:true,products:[dish,...drinks,combo,secondCombo]}));
   calls.push(JSON.parse(request.body));
   return new Response(JSON.stringify({ok:false,code:'COMBO_PRICE_CHANGED'}),{status:409});
  };
 }});
const {window}=dom;
try {
 await tick();
 const d=window.document;
 assert.ok(d.getElementById('retry'),'catalog failure exposes a retry');
 assert.equal(typeof retryCatalog,'function','catalog failure schedules an automatic retry');
 retryCatalog();
 await tick();
 assert.equal(catalogAttempts,2);
 assert.equal(d.getElementById('retry'),null);
 const click = selector => {
  const button=d.querySelector(selector);
  assert.ok(button,selector);
  button.click();
 };
 window.eval("cafeSection='combo';renderCategories();renderProducts()");
 const card=d.querySelector('[data-card="'+id+'"]');
 const inline='[data-card="'+id+'"]';
 const button=inline+' [data-combo-submit]';
 assert.equal(card.querySelector('details').open,true);
 assert.equal(card.querySelectorAll('.storefront-combo-contents li').length,5);
 const classicPreview=card.querySelector('.storefront-combo-preview');
 assert.match(classicPreview.textContent,/Айран турецкий классический · 500 мл/);
 assert.match(classicPreview.textContent,/Манты с говядиной · 2 шт\. по 100 г/);
 assert.match(card.querySelector('.storefront-combo-saving').textContent,/Выгода 10\s*000/);
 assert.doesNotMatch(card.textContent,/90\s*000|%|По отдельности/);
 assert.equal(card.querySelector('s'),null);
 assert.ok(card.querySelector('.storefront-combo-photo').src.endsWith('/assets/combo.webp'));
 assert.equal(card.querySelector('.storefront-combo-included li:first-child img'),null);
 assert.equal(card.querySelector('[data-combo-choice="drink"]:checked').value,'ayran-500');
 assert.equal(card.querySelector('[data-combo-choice="drink"][value="sold-out"]').disabled,true);
 assert.ok(card.querySelector('[data-combo-choice="drink"][value="large"]').closest('label').querySelector('img').src.endsWith('/assets/large.webp'));
 assert.equal(card.querySelector('[data-combo-extra="different-dish"]'),null);
 assert.equal(card.querySelector('[data-combo-extra="bread-220"]'),null);
 const kulcha=card.querySelector('[data-combo-extra="kulcha-100"]');
 assert.equal(kulcha.tagName,'OUTPUT');
 kulcha.parentElement.querySelector('[data-combo-step="1"]').click();
 assert.match(d.querySelector(button).textContent,/95\s*000/);
 kulcha.parentElement.querySelector('[data-combo-step="-1"]').click();

 const extraDrink=card.querySelector('[data-combo-extra="extra-drink"]');
 assert.equal(extraDrink.tagName,'OUTPUT');
 const extraDrinkPlus=extraDrink.parentElement.querySelector('[data-combo-step="1"]');
 extraDrinkPlus.click();
 assert.equal(extraDrink.value,'1');
 assert.equal(extraDrinkPlus.disabled,true);
 assert.match(d.querySelector(button).textContent,/110\s*000/);
 extraDrink.parentElement.querySelector('[data-combo-step="-1"]').click();

 const second=d.querySelector('[data-inline-combo="'+secondComboId+'"]');
 const preview=second.closest('article').querySelector('.storefront-combo-preview');
 assert.equal(second.open,false);
 assert.deepEqual([...preview.querySelectorAll('li')].map(row=>row.textContent),[
  'Плов с ягнёнком (150 г риса и 25 г мяса) + Манты с говядиной · 2 шт. по 100 г',
  'Салат Ачичук (нарезанные овощи) · 200 г','Самса с говядиной · ≈ 150 г','Чёрный чай с лимоном · 900 мл'
 ]);
 assert.equal(preview.querySelectorAll('img').length,4);
 assert.ok(preview.querySelector('li:first-child img').src.endsWith('/eastern-feast-plov-two-manti.webp'));
 assert.equal(preview.querySelector('img[src*="old-plov-and-salad"], img[src*="separate-beef-manti"]'),null);
 second.open=true;
 await tick();
 assert.equal(card.querySelector('details').open,false);
 assert.equal(second.querySelector('[data-combo-choice="manti"]').closest('label').querySelector('img'),null);
 click('[data-inline-combo="'+secondComboId+'"] [data-combo-choice="manti"][value="pumpkin"]');
 assert.match(preview.querySelector('li:first-child').textContent,/Манты с тыквой · 2 шт\. по 100 г/);
 assert.equal(preview.querySelectorAll('li').length,4);
 const quote=window.ummaCafeCombo.quote(secondCombo.comboConfiguration,{choices:{samsa:'beef',manti:'pumpkin',drink:'regular'},extras:{}});
 assert.ok(quote.comboComponents.some(line=>line.id==='plov'&&line.amount===175));
 assert.ok(quote.comboComponents.some(line=>line.productId===pumpkinMantiId&&line.pieceCount===2));
 click('[data-inline-combo="'+secondComboId+'"] [data-combo-choice="drink"][value="large"]');
 assert.match(preview.textContent,/Зелёный чай · 900 мл/);
 assert.ok(preview.querySelector('li:last-child img').src.endsWith('/assets/green-tea.webp'));
 assert.equal(second.querySelector('.storefront-combo-included'),null);
 assert.equal(card.querySelector('[data-combo-choice="drink"]:checked').value,'ayran-500');
 card.querySelector('details').open=true;
 await tick();
 assert.equal(second.open,false);
 assert.equal(second.querySelector('[data-combo-choice="drink"]:checked').value,'large');
 assert.match(d.querySelector(button).textContent,/Оформить · 80\s*000/);
 click(button);
 assert.equal(d.querySelector('#dishDetails').open,false);
 assert.equal(d.querySelector('#checkout').open,true);
 assert.equal(d.querySelector('#checkout').dataset.stage,'checkout');
 click('#closeCart');
 click(inline+' [data-combo-choice="drink"][value="large"]');
 const updatedClassicPreview=d.querySelector(inline+' .storefront-combo-preview');
 assert.match(updatedClassicPreview.textContent,/Айран с зеленью · 500 мл/);
 assert.doesNotMatch(updatedClassicPreview.textContent,/Айран турецкий классический/);
 const extra=d.querySelector('[data-combo-extra="sauce"]');
 const stepper=extra.closest('.storefront-combo-stepper');
 for(let quantity=0;quantity<3;quantity++)stepper.querySelector('[data-combo-step="1"]').click();
 assert.equal(extra.value,'3');
 assert.match(d.querySelector('[data-combo-submit]').textContent,/120\s*000/);
 for(let quantity=0;quantity<2;quantity++)stepper.querySelector('[data-combo-step="-1"]').click();
 assert.equal(extra.value,'1');
 assert.match(d.querySelector(button).textContent,/100\s*000/);
 const extrasPanel=extra.closest('details');
 extrasPanel.open=true;
 window.eval('renderProducts()');
 assert.equal(d.querySelector(inline+' [data-combo-choice="drink"]:checked').value,'large');
 assert.equal(d.querySelector(inline+' [data-combo-extra="sauce"]').value,'1');
 assert.equal(d.querySelector(inline+' .storefront-combo-extras').open,true);
 click(button);
 assert.equal(d.querySelector('#checkout').dataset.stage,'checkout');
 click('#backToCart');
 assert.equal(d.querySelectorAll('#cartItems .cart-row').length,2);
 assert.match(d.querySelector('#cartItems').textContent,/500 мл/);
 assert.match(d.querySelector('#cartItems').textContent,/Соус/);
 click('#cartItems .cart-row:first-child [data-dish]');
 assert.equal(d.querySelector('#comboConfigurator [data-combo-choice="drink"]:checked').value,'ayran-500');
 assert.equal(d.querySelector('#comboConfigurator [data-combo-extra="different-dish"]'),null);
 click('#comboConfigurator [data-combo-submit]');
 assert.equal(d.querySelectorAll('#cartItems .cart-row').length,2);
 if(d.querySelector('#checkout').dataset.stage==='cart')click('#continueCheckout');
 click('[name=checkoutOrderMode][value=pickup]');
 click('#checkoutNext');
 click('[name=paymentMethod][value=cash]');
 d.querySelector('#form').dispatchEvent(new window.Event('submit',{cancelable:true}));
 await tick();
 const checkout=calls.find(call=>call.action==='create');
 assert.equal(checkout.items.length,2);
 assert.deepEqual(checkout.items.map(item=>item.productId),[id,id]);
 assert.deepEqual(checkout.items.map(item=>item.expectedUnitPriceVnd).sort((a,b)=>a-b),[80000,100000]);
 assert.deepEqual(checkout.items.find(item=>item.expectedUnitPriceVnd===100000).comboSelection,{choices:{drink:'large'},extras:{sauce:1}});
 assert.match(d.querySelector('#result').textContent,/Проверьте комплектацию/);
 console.log('PASS inline combo, relevant extras, preserved selections, direct checkout, cart editing and server reprice.');
} finally {
 window.close();
}
