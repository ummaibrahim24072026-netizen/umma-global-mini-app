import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const dishId='11111111-1111-4111-8111-111111111111';
const extraId='22222222-2222-4222-8222-222222222222';
const base={id:dishId,name_ru:'Яичница из трёх яиц',price_vnd:40000,available:2,stockManaged:true};
const extra={id:extraId,variantOf:dishId,name_ru:'Яичница из четырёх яиц',price_vnd:50000,available:1,stockManaged:true};
const html=readFileSync('menu/index.html','utf8');
const calls=[];
let eggStock=1;
const dom=new JSDOM(html,{url:'https://qa.invalid/menu/',runScripts:'dangerously',pretendToBeVisual:true,
  beforeParse(window){
    window.AbortSignal=AbortSignal;
    window.localStorage.setItem('umma-menu-language','ru');
    window.HTMLDialogElement.prototype.show=window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
    window.HTMLDialogElement.prototype.close=function(){this.open=false;};
    for(const path of ['js/cafe/public-menu-i18n.js','js/cafe/public-menu-extras.js','js/cafe/combo-configurator.js']){
      window.eval(readFileSync(path,'utf8'));
    }
    window.fetch=async (url,request)=>{
      if(request?.body){
        calls.push(JSON.parse(request.body));
        return new Response(JSON.stringify({ok:false,code:'STOCK_UNAVAILABLE'}),{status:409});
      }
      return new Response(JSON.stringify({ok:true,products:[base,{...extra,available:eggStock}]}));
    };
  }});
const {window}=dom;
try{
  await new Promise(resolve=>setTimeout(resolve,25));
  const find=selector=>{
    const element=window.document.querySelector(selector);
    assert.ok(element,selector);
    return element;
  };
  const openDish=()=>find(`[data-card="${dishId}"] button.cafe-add`).click();
  assert.equal(window.document.querySelector(`[data-card="${extraId}"]`),null);
  openDish();
  const extraRow='#eggConfigurator .storefront-combo-extras';
  const plus=extraRow+' [data-combo-step="1"]';
  const minus=extraRow+' [data-combo-step="-1"]';
  assert.equal(find(extraRow).open,true);
  assert.equal(find(extraRow+' output').value,'0');
  find(plus).click();
  assert.equal(find(plus).disabled,true,'one additional egg per portion');
  find(minus).click();
  assert.match(find('#eggServingPrice').textContent,/40\s*000/);
  find(plus).click();
  assert.match(find('#eggServingPrice').textContent,/50\s*000/);
  find('#addEggServing').click();
  openDish();
  assert.equal(find(extraRow+' output').value,'0');
  assert.equal(find(plus).disabled,true);
  assert.match(find('#eggServingPrice').textContent,/40\s*000/);
  find('#addEggServing').click();
  assert.equal(window.document.querySelectorAll('#cartItems .cart-row').length,2);
  assert.match(find('#cartItems').textContent,/из четырёх яиц/);
  assert.match(find('#cartTotal').textContent,/90\s*000/);
  assert.equal(find(`#cartItems [data-id="${dishId}"][data-change="1"]`).disabled,true);
  assert.equal(find(`#cartItems [data-id="${extraId}"][data-change="1"]`).disabled,true);
  find('#openCart').click();
  find('#continueCheckout').click();
  find('#form').dispatchEvent(new window.Event('submit',{cancelable:true}));
  await new Promise(resolve=>setTimeout(resolve,25));
  assert.deepEqual(calls.find(call=>call.action==='create')?.items.toSorted((a,b)=>a.productId.localeCompare(b.productId)),[
    {productId:dishId,quantity:1},{productId:extraId,quantity:1},
  ]);
  eggStock=0;
  await window.eval('refreshAvailability()');
  assert.equal(find('#submit').disabled,true);
  console.log('PASS breakfast extra egg selection, shared portion limit, checkout and stock changes.');
}finally{
  window.close();
}
