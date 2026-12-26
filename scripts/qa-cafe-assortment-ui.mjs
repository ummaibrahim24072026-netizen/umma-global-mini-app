import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';

const id='b2a5b854-7441-4595-8084-97022a705944';
const location='e22788bd-4734-4b3a-911e-ba103d52617a';
const item={id,name_ru:'Дамлама овощная',name_en:'Vegetable damlama',name_vi:'Damlama rau củ',
 assortment:{kind:'special',selling:false,allowWait:true,allowRequest:true,minPortions:2,leadMinutes:60}};
const waits=[];
const requests=[];
let guestKey='';
const calls=[];
const dom=new JSDOM('<button id="alerts" hidden></button><div id="products"></div>',{
 url:'https://example.test/menu/',runScripts:'outside-only',pretendToBeVisual:true,
});
const {window}=dom;
const {document}=window;
window.prompt=()=> 'Test voter';
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
window.HTMLDialogElement.prototype.close=function(){this.open=false;};
window.fetch=async(url,init)=>{
 const body=JSON.parse(init.body);
 calls.push(body);
 assert.equal(body.locationId,location);
 if(body.guestToken){
  assert.match(body.guestToken,/^[a-f0-9]{64}$/);
  guestKey||=body.guestToken;
  assert.equal(guestKey,body.guestToken);
 }
 if(body.action==='wait')waits.splice(0,waits.length,{id,productId:id,product:item});
 if(body.action==='unwait')waits.length=0;
 if(body.action==='request')requests.push({id:body.details.requestId,product:item,state:'pending',
  requested_at:body.details.requestedAt,quantity:body.details.quantity,fulfillment:body.details.fulfillment,revision:0});
 return {ok:true,json:async()=>({ok:true,waits:[...waits],requests:[...requests],unread:0})};
};
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
try{
 for(const path of ['assortment-copy.js','assortment-customer.js'])window.eval(readFileSync('js/cafe/'+path,'utf8'));
 const copy=window.ummaAssortmentCopy;
 assert.equal(copy.languages.length,18);
 for(const language of copy.languages)
  for(const key of ['demand','wait','readyMessage','proposed','confirmed','rejected','error','intake'])
   assert.ok(copy.text(key,language),language+' '+key);
 let language='ru',lastPayment=null;
 const root=document.querySelector('#products'),button=document.querySelector('#alerts');
 const context=window.ummaAssortmentCustomer.mount({
  root,button,location:()=>location,language:()=>language,locale:()=>language,announceReady:false,
  findProduct:value=>value===id?item:null,openProduct(){},
  render(){root.innerHTML=context.actions(item,false);},
  checkout(request){lastPayment=request;},
 });
 assert.equal(context.actions(item,true),'');
 root.innerHTML=context.actions(item,false);
 context.enable();
 assert.match(root.textContent,/Соберём желающих — приготовим/);
 assert.equal(root.querySelector('[data-assortment-wait]').textContent,'Я хочу');
 assert.match(context.actions({...item,assortment:{...item.assortment,kind:'request_only'}},false),/Готовим по специальному заказу/);
 assert.match(context.actions({...item,assortment:{...item.assortment,allowWait:false}},false),/Сейчас недоступно/);
 root.querySelector('[data-assortment-wait]').click();
 await tick();
 assert.equal(root.querySelector('[data-assortment-wait]').getAttribute('aria-pressed'),'true');
 assert.equal(root.querySelector('[data-assortment-wait]').textContent,'Уведомление включено');
 assert.equal(waits.length,1);
 assert.equal(calls.find(call=>call.action==='wait').details.voterName,'Test voter');
 assert.equal(window.localStorage.getItem('umma-cafe-assortment-client'),guestKey);
 root.querySelector('[data-assortment-wait]').click();
 await tick();
 assert.equal(waits.length,0);
 root.querySelector('[data-assortment-request]').click();
 const dialog=document.querySelector('dialog'),form=dialog.querySelector('form');
 assert.equal(form.elements.quantity.min,'2');
 assert.equal(form.elements.quantity.value,'2');
 form.elements.time.value='2027-07-01T19:00';
 form.elements.fulfillment.value='pickup';
 form.elements.comment.value='<img src=x onerror="alert(1)">';
 form.dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));
 await tick();
 assert.equal(requests.length,1);
 assert.equal(calls.find(call=>call.action==='request').details.requestedAt,'2027-07-01T19:00:00+07:00');
 button.click();
 await tick();
 assert.match(dialog.textContent,/Ожидает подтверждения/);
 assert.equal(dialog.querySelector('[data-assortment-decision="checkout"]'),null);
 const menuStatus=document.querySelector('.cafe-assortment-announcement');
 const previousStatus=menuStatus.textContent;
 waits.push({id,productId:id,product:item,notifiedAt:'2027-07-01T08:00:00Z'});
 button.click();
 await tick();
 assert.match(button.textContent,/\(1\)/);
 assert.match(dialog.textContent,/Блюдо, которое вы ждали, уже готово/);
 assert.equal(menuStatus.textContent,previousStatus);
 waits.length=0;
 requests[0]={...requests[0],state:'confirmed',offered_at:requests[0].requested_at,offer_amount_vnd:180000,
  decision_note:'<img src=x onerror="alert(1)">',revision:1};
 button.click();
 await tick();
 assert.equal(dialog.querySelector('img'),null);
 dialog.querySelector('[data-assortment-decision="checkout"]').click();
 assert.equal(lastPayment?.id,requests[0].id);
 language='vi';
 assert.match(context.actions(item,false),/Mình muốn thử/);
 document.body.insertAdjacentHTML('beforeend','<button id="manageCafeAssortment" hidden></button>'+
  '<select id="readyStockLocation"><option value="'+location+'">UMMA CAFE</option></select>'+
  '<section id="webOverview"><select id="webOverviewLocation"><option value="'+location+'">UMMA CAFE</option></select>'+
  '<p id="webOverviewStatus"></p><section id="ownerHome"><button id="ownerHomeAi">UMMA AI</button></section></section>');
 const staffProduct={...item,...item.assortment,hidden:false,revision:0,waiting:0,requestedPortions:0};
 let canConfigure=true,canViewVoters=true,stockChanges=0,failDemand=false;
 const demandCalls=[];
 window.CSS??={};
 window.CSS.escape??=value=>value;
 window.ummaStaffAuth={credential:()=>'fixture'};
 document.documentElement.lang='ru';
 document.addEventListener('umma:stock-changed',()=>stockChanges++);
 window.fetch=async(url,init)=>{
  const {action,details,locationId}=JSON.parse(init.body);
  if(action==='staffList'&&failDemand)throw Error('offline');
  if(action==='activeWaits'){
   demandCalls.push({details,locationId});
   return {ok:true,json:async()=>({ok:true,waits:[{voterName:'<Имя клиента>',createdAt:'2026-12-26T05:00:00Z',identifiedBy:'self_reported'}]})};
  }
  if(action==='configure'){
   assert.deepEqual(details,{productId:id,revision:staffProduct.revision,kind:'special',
    hidden:!staffProduct.hidden,allowWait:true,allowRequest:true,minPortions:2,leadMinutes:60});
   staffProduct.hidden=details.hidden;
   staffProduct.revision++;
  }
  const branchProducts=[{...staffProduct,waitingCount:3,waitingTarget:10},
   {...staffProduct,id:'second',name_ru:'Угро',waitingCount:0,waitingTarget:10}];
  return {ok:true,json:async()=>({ok:true,products:branchProducts,requests:[],canConfigure,canViewVoters})};
 };
 window.eval(readFileSync('js/cafe/assortment-work.js','utf8'));
 document.dispatchEvent(new window.CustomEvent('umma:staff-ready',{detail:{user:{role:'super_admin'}}}));
 await tick();
 const manage=document.querySelector('#manageCafeAssortment');
 const demand=document.querySelector('#webCustomerDemand');
 const votesButton=document.querySelector('.work-customer-demand-open');
 assert.equal(votesButton.hidden,true);
 document.dispatchEvent(new window.CustomEvent('umma:staff-tab',{detail:'overview'}));
 await tick();
 assert.equal(votesButton.hidden,false);
 assert.equal(votesButton.previousElementSibling.id,'ownerHomeAi');
 assert.equal(votesButton.textContent,'Голоса клиентов');
 assert.equal(document.querySelector('#webOverview #webCustomerDemandRows'),null);
 assert.equal(demand.open,false);
 votesButton.click();
 await tick();
 assert.equal(demand.open,true);
 assert.equal(demand.querySelector('progress').value,3);
 assert.equal(demand.querySelector('progress').max,10);
 assert.equal(demand.querySelector('details').open,false);
 assert.equal(demand.querySelector('details').hidden,false);
 assert.equal(demand.querySelector('details summary').textContent,'Без голосов (1)');
 demand.querySelector('[data-demand-voters]').click();
 await tick();
 const voterList=document.querySelector('[data-demand-voter-list]');
 assert.equal(voterList.querySelector('strong').textContent,'<Имя клиента>');
 assert.deepEqual(demandCalls,[{details:{productId:id},locationId:location}]);
 voterList.closest('dialog').querySelector('[data-work-assortment="close"]').click();
 assert.equal(demand.open,true);
 failDemand=true;
 demand.querySelector('#webCustomerDemandRefresh').click();
 await tick();
 assert.match(demand.querySelector('[role=status]').textContent,/Не удалось обновить голоса/);
 failDemand=false;
 canViewVoters=false;
 demand.querySelector('#webCustomerDemandRefresh').click();
 await tick();
 assert.equal(demand.querySelector('[data-demand-voters]'),null);
 assert.equal(demand.querySelector('progress').value,3);
 demand.querySelector('#webCustomerDemandClose').click();
 assert.equal(demand.open,false);
 assert.equal(manage.hidden,false);
 document.dispatchEvent(new window.CustomEvent('umma:staff-tab',{detail:'pos'}));
 assert.equal(manage.hidden,true);
 manage.click();
 assert.equal(document.querySelector('dialog[open]'),null);
 document.dispatchEvent(new window.CustomEvent('umma:staff-tab',{detail:'portions'}));
 await tick();
 assert.equal(manage.hidden,false);
 manage.click();
 await tick();
 const workDialog=document.querySelector('dialog[open]');
 const visibility=()=>workDialog.querySelector('[data-work-assortment="visibility"]');
 workDialog.querySelector('details').open=true;
 assert.equal(visibility().textContent,'Скрыть из меню');
 visibility().click();
 await tick();
 assert.match(workDialog.querySelector('summary').textContent,/Скрыто из меню/);
 assert.equal(visibility().textContent,'Вернуть в меню');
 assert.equal(workDialog.querySelector('[data-work-assortment="sale"]'),null);
 visibility().click();
 await tick();
 assert.equal(visibility().textContent,'Скрыть из меню');
 assert.equal(staffProduct.hidden,false);
 assert.equal(staffProduct.selling,false);
 assert.equal(stockChanges,2);
 canConfigure=false;
 workDialog.querySelector('[data-work-assortment="refresh"]').click();
 await tick();
 assert.equal(visibility(),null);
 console.log('PASS assortment UI: waiting persistence/lifecycle, valid schedule and portions, escaped notes, approved-only checkout, localized actions, authorized hide and restore.');
}finally{window.close();}
