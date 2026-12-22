import {JSDOM} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=p=>readFileSync(p,'utf8'),tick=()=>new Promise(r=>setTimeout(r,25));
const html=read('staff.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html?work=pos',pretendToBeVisual:true});
const w=dom.window,d=w.document;
w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.ummaKitchen={open(){}};
w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
let refresh;
w.setInterval=fn=>{if(fn.name==='refreshStock')refresh=fn;return 1;};
const dishes=[{id:'plov',name_ru:'Плов',price_vnd:120000},{id:'manti',name_ru:'Манты',price_vnd:150000}];
let stock=[{id:'plov',available:3,plannedQuantity:12,plannedAvailable:7,plannedReadyAt:'2026-11-11T11:30:00Z',planRevision:'batch-1'},
 {id:'manti',available:0,plannedQuantity:8,plannedAvailable:6,plannedReadyAt:'2026-11-11T12:00:00Z',planRevision:'batch-2'}];
let catalogCalls=0;
let created, settled, handover, internalIssue, correction, qrCorrection;
w.confirm=()=>true;w.qrcode=()=>({addData(){},make(){},createSvgTag(){return '<svg></svg>';}});
const counterIssues=[];
const paidPreorder={id:'counter-preorder',order_number:456,order_type:'pickup',location_id:'cafe',
 status:'pending',payment_status:'paid',created_via:'staff',staffRole:'cashier',canAcceptPayments:true,
 preorder_waiting:true,total_vnd:270000,cafe_order_items:[{product_name_ru:'Манты',quantity:1},{product_name_ru:'Плов',quantity:1}]};
const openItems=[
 {id:'existing-manti',product_name_ru:'Манты',quantity:1,unit_price_vnd:150000},
 {id:'existing-plov',product_name_ru:'Плов',quantity:1,unit_price_vnd:120000},
];
w.fetch=async(url,o)=>{
 const b=JSON.parse(o?.body||'{}');let out={ok:true};
 if(url.includes('cafe-guest-order?catalog=1')){catalogCalls++;assert.match(url,/location=cafe/);out={ok:true,products:stock};}
 else if(url.endsWith('cafe-menu'))out={ok:true,products:dishes,inventory:[],inventoryControlEnabled:true};
 else if(url.endsWith('create-cafe-order')){
  created=b;
  out={ok:true,order:{id:'counter-preorder',orderNumber:456,totalVnd:270000,status:'pending',preorderWaiting:true}};
 }
 else if(b.action==='settle'){
  settled=b;
  out={ok:true,order:{id:'counter-preorder',status:'pending',paymentStatus:'paid'}};
 }
 else if(url.endsWith('cafe-counter-issues')){
  counterIssues.push(b);
  if(b.action==='catalog')out={ok:true,manager:false,products:dishes.map(p=>({id:p.id,label:p.name_ru,quantity:3})),staff:[]};
  if(b.action==='create')internalIssue=b;
  if(b.action==='list')out={ok:true,manager:false,operations:[
   {id:'historic-payer',kind:'payer',recipient:'Имя из старой записи',createdAt:'2026-11-11T11:30:00Z',items:[]},
   {id:'family-issue',kind:'family',status:'issued',destination:'home',createdAt:'2026-11-11T11:30:00Z',items:[]},
  ]};
 }
 else if(url.endsWith('cafe-counter-edit')){
  assert.ok(['unpaid-preorder','unpaid-qr'].includes(b.orderId));
  if(b.action==='load')out={ok:true,revision:'a'.repeat(32),lines:openItems,deliveryFee:0,discount:0};
  if(b.action==='save'){
   if(b.orderId==='unpaid-qr'){qrCorrection=b;out={ok:true,totalVnd:390000};}
   else {correction=b;out={ok:true,totalVnd:360000};}
  }
 }
 else if(b.action==='payment'&&b.orderId==='unpaid-qr')out.payment={account:'123456789',reference:'UMMA 457',qrPayload:qrCorrection?'updated-qr':'original-qr'};
 else if(b.action==='list'&&settled)out.orders=[
  {...paidPreorder,id:'unpaid-qr',order_number:457,payment_status:'pending',payment_method:'qr',payment_timing:'now',total_vnd:qrCorrection?390000:270000,cafe_order_items:qrCorrection?[...openItems,{id:'added-plov',product_name_ru:'Плов',quantity:1,unit_price_vnd:120000}]:openItems},
  {...paidPreorder,...(handover?{status:'completed',preorder_waiting:false}:{})},
  {...paidPreorder,id:'client-preorder',created_via:'customer'},
  {...paidPreorder,id:'unpaid-preorder',payment_status:'pending',payment_method:'cash',
   ...(correction?{total_vnd:360000,cafe_order_items:[{...openItems[1],quantity:3}]}:{cafe_order_items:openItems})},
 ];
 else if(b.action==='updateStatus')handover=b;
 else if(b.action==='me')out={ok:true,user:{id:100,role:'employee',name:'Майя'},assignments:[{location_id:'cafe',staff_role:'kitchen',can_accept_payments:true}],locations:[{id:'cafe',name:'HALAL UMMA',ready_stock_enabled:true}]};
 return new Response(JSON.stringify(out));
};
w.eval(read('js/cafe/web-session.js'));w.ummaStaffAuth.save('a'.repeat(64));w.eval(read('js/cafe/order-requests.js'));w.eval(read('js/cafe/counter-issues.js'));w.eval(read('js/cafe/combo-configurator.js'));w.eval(read('js/cafe/web-operations.js'));
await tick();await tick();
assert.equal(d.body.dataset.workspace,'pos','a combined kitchen and counter account can open the POS directly');
const card=id=>d.querySelector('[data-pos-product="'+id+'"]');
assert.match(card('plov').textContent,/В наличии: 3/);
assert.match(card('plov').textContent,/Следующая партия: 7/);
assert.match(card('plov').textContent,/18:30/);
assert.match(card('plov').textContent,/11\.11/);
assert.match(card('manti').textContent,/В наличии: 0/);
assert.match(card('manti').textContent,/Следующая партия: 6/);
assert.equal(card('manti').querySelector('[data-pos-add]').disabled,true,'planned portions cannot be sold as ready');
const preorder=card('manti').querySelector('[data-pos-preorder]');
assert.equal(preorder.disabled,false);
preorder.click();
assert.match(d.getElementById('posCart').textContent,/Манты · Предзаказ к/);
const dishDialog=d.getElementById('posDishDialog');
card('plov').querySelector('.pos-product-bottom b').click();
assert.equal(dishDialog.open,true,'the whole card opens the customer-style dish sheet');
assert.match(dishDialog.querySelector('h2').textContent,/Плов/);
dishDialog.querySelector('[data-pos-dish-submit]').click();
assert.equal(dishDialog.open,false);
assert.match(d.getElementById('posCart').textContent,/Плов/);
stock=[{id:'plov',available:1,plannedQuantity:0,plannedAvailable:0,plannedReadyAt:null,planRevision:null},{...stock[1],plannedAvailable:4}];
refresh();await tick();await tick();
assert.equal(catalogCalls,2);
assert.match(card('plov').textContent,/В наличии: 1/);
assert.doesNotMatch(card('plov').textContent,/Следующая партия/);
assert.match(card('manti').textContent,/Следующая партия: 4/);
assert.match(d.getElementById('posCart').textContent,/Плов/,'refresh preserves the current order');
d.querySelector('[data-pos-service=pickup]').click();
assert.equal(d.getElementById('counterCheckout').disabled,false);
d.getElementById('counterCheckout').click();
d.querySelector('[data-counter-method=cash]').click();
d.getElementById('posCash').value='300000';
d.getElementById('posForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await tick();await tick();
assert.deepEqual(created.items,[
 {productId:'manti',quantity:1,planRevision:'batch-2'},
 {productId:'plov',quantity:1},
]);
assert.equal(settled.orderId,'counter-preorder');
assert.equal(settled.tenderedAmountVnd,300000);
assert.equal(settled.changeGivenVnd,30000);
assert.match(d.getElementById('posPaymentHint').textContent,/Оплачено/);
assert.equal(d.getElementById('counterIssuePayer'),null);
d.querySelector('[data-counter-view=orders]').click();
await tick();await tick();
assert.ok(d.querySelector('[data-counter-order=counter-preorder]'));
assert.equal(d.querySelector('[data-counter-payer]'),null);
const editor=d.getElementById('counterOrderEdit');
assert.equal(d.querySelector('[data-counter-order=counter-preorder] [data-counter-action=edit]'),null);
d.querySelector('[data-counter-order=unpaid-preorder] [data-counter-action=edit]').click();
await tick();
assert.equal(editor.open,true);
assert.equal(d.getElementById('counterOrderEditSave').disabled,true);
editor.querySelector('[data-edit-remove="0"]').click();
const editedQuantity=editor.querySelector('[data-edit-quantity="1"]');
editedQuantity.value='2';
editedQuantity.dispatchEvent(new w.Event('input',{bubbles:true}));
const picker=d.getElementById('counterOrderEditProduct');
picker.value='plov';
picker.dispatchEvent(new w.Event('change',{bubbles:true}));
d.getElementById('counterOrderEditAdd').click();
assert.equal(dishDialog.open,true);
dishDialog.querySelector('[data-pos-dish-submit]').click();
assert.match(d.getElementById('counterOrderEditTotal').textContent,/360.000/);
d.getElementById('counterOrderEditForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
await tick();await tick();
assert.equal(editor.open,false);
assert.deepEqual(correction.changes,[{lineId:'existing-manti',quantity:0},{lineId:'existing-plov',quantity:2}]);
assert.deepEqual(correction.additions,[{productId:'plov',quantity:1,expectedUnitPriceVnd:120000}]);
assert.match(d.querySelector('[data-counter-order=unpaid-preorder]').textContent,/360.000/);
// A QR already displayed can be amended only after a cashier confirms no payment has arrived.
d.querySelector('[data-counter-order=unpaid-qr] [data-counter-action=pay]').click();
await tick();await tick();
const addPayment=d.getElementById('counterPaymentEdit');
assert.equal(addPayment.hidden,false);
addPayment.click();await tick();
assert.equal(editor.open,true);
assert.equal(editor.querySelector('[data-edit-remove="0"]'),null,'existing paid-screen lines are read-only');
picker.value='plov';picker.dispatchEvent(new w.Event('change',{bubbles:true}));
d.getElementById('counterOrderEditAdd').click();
dishDialog.querySelector('[data-pos-dish-submit]').click();
d.getElementById('counterOrderEditForm').dispatchEvent(new w.Event('submit',{cancelable:true}));
await tick();await tick();await tick();
assert.deepEqual(qrCorrection.changes,[]);
assert.deepEqual(qrCorrection.additions,[{productId:'plov',quantity:1,expectedUnitPriceVnd:120000,paymentNotReceived:true}]);
assert.match(d.getElementById('counterPaymentSummary').textContent,/390.000/);
d.getElementById('counterPaymentBack').click();await tick();
const journal=d.getElementById('counterIssueJournal');
journal.open=true;
await tick();await tick();
assert.match(journal.textContent,/Питание семьи/);
assert.doesNotMatch(journal.textContent,/Имя из старой записи/);
journal.open=false;
const button=d.querySelector('[data-counter-action=issue-preorder]');
assert.equal(d.querySelectorAll('[data-counter-action=issue-preorder]').length,1);
assert.equal(button.dataset.orderId,'counter-preorder');
const dialog=d.getElementById('counterPreorderHandover');
dialog.showModal=()=>{dialog.open=true;};
dialog.close=()=>{dialog.open=false;};
button.click();
assert.equal(dialog.open,true);
assert.equal(handover,undefined,'Clicking the order action does not complete it before confirmation');
assert.match(dialog.textContent,/Манты × 1/);
dialog.close();
assert.equal(handover,undefined,'Dismissing confirmation preserves the order');
button.click();
d.getElementById('counterPreorderHandoverConfirm').click();
await tick();await tick();
assert.equal(handover.orderId,'counter-preorder');
assert.equal(handover.status,'completed');
assert.equal(handover.note,'counter_preorder_handover');
assert.equal(d.querySelector('[data-counter-order=counter-preorder]'),null);
d.querySelector('[data-counter-filter=closed]').click();
assert.match(d.querySelector('[data-counter-order=counter-preorder]').textContent,/Выдан/);
const internalDialog=d.getElementById('counterIssueDialog');
internalDialog.showModal=()=>{internalDialog.open=true;};
internalDialog.close=()=>{internalDialog.open=false;};
d.querySelector('[data-counter-view=sale]').click();
card('plov').querySelector('[data-pos-add]').click();
d.getElementById('counterIssueOpen').click();
await tick();
const internalForm=d.getElementById('counterIssueForm');
assert.equal(internalDialog.open,true);
assert.equal(internalForm.elements.productId.value,'plov');
assert.equal([...internalForm.elements.kind.options].some(o=>o.value==='credit'),false,'cashiers cannot open personal accounts');
internalForm.elements.kind.value='family';
internalForm.elements.kind.dispatchEvent(new w.Event('change',{bubbles:true}));
assert.deepEqual([...internalForm.querySelectorAll('[name=destination]')].map(radio=>radio.value),['cafe','school','home']);
internalForm.querySelector('[name=destination][value=home]').checked=true;
internalForm.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await tick();
assert.equal(internalIssue.kind,'family');
assert.equal(internalIssue.destination,'home');
assert.deepEqual(internalIssue.items,[{productId:'plov',quantity:1}]);
assert.equal(internalIssue.prepare,false);
assert.equal(internalDialog.open,false);
assert.equal(d.getElementById('counterIssueOpen').hidden,true);
assert.equal(counterIssues.filter(r=>r.action==='create').length,1);
dishes.push(
 {id:'eggs',sku:'UMMA-CAFE-FRIED-EGGS',name_ru:'Яичница из трёх яиц',price_vnd:40000},
 {id:'eggs-extra',sku:'UMMA-CAFE-FRIED-EGGS-EXTRA',name_ru:'Яичница из четырёх яиц',price_vnd:50000},
);
const eggStock = {id:'eggs',available:2,eggStockAvailable:10,eggUnitsPerPortion:3};
const extraEggStock = {id:'eggs-extra',variantOf:'eggs',available:1,eggStockAvailable:10,eggUnitsPerPortion:4};
stock.push(eggStock,extraEggStock);
refresh();await tick();
assert.equal(card('eggs-extra'),null,'the add-on has no standalone card');
const addEgg=()=>card('eggs').querySelector('[data-pos-add="eggs"]');
assert.equal(card('eggs').querySelectorAll('[data-pos-add]').length,1);
addEgg().click();
assert.equal(dishDialog.open,true);
const portionCount=()=>dishDialog.querySelector('#posEggPortions output').value;
const extraEggCount=()=>dishDialog.querySelector('#posEggOptions output').value;
assert.equal(portionCount(),'1','starts with one portion');
assert.equal(extraEggCount(),'0','starts with a regular serving');
dishDialog.querySelector('[data-egg-portion="1"]').click();
assert.equal(portionCount(),'2','staff can add a second portion');
assert.equal(extraEggCount(),'0','adding a portion does not select an extra egg');
dishDialog.querySelector('[data-egg-portion="-1"]').click();
dishDialog.querySelector('[data-pos-dish-submit]').click();
card('eggs').querySelector('[data-pos-open]').click();
const eggDialog=dishDialog;
const plus=eggDialog.querySelector('[data-combo-step="1"]');
for(let i=0;i<4;i++)plus.click();
assert.equal(extraEggCount(),'4');
assert.equal(plus.disabled,true,'the cart already uses three of the ten eggs');
eggDialog.querySelector('[data-pos-dish-submit]').click();
assert.equal(eggDialog.open,false);
assert.equal(addEgg().disabled,true,'the regular serving uses the same remaining eggs');
assert.match(d.getElementById('posTotal').textContent,/120\.000/);
d.querySelector('#posCart [data-id="eggs"][data-pos-delta="1"]').click();
assert.match(d.getElementById('posTotal').textContent,/120\.000/,'both variations use the same egg stock');
d.querySelector('[data-pos-service=pickup]').click();
eggStock.eggStockAvailable=extraEggStock.eggStockAvailable=9;
refresh();await tick();
assert.equal(d.getElementById('counterCheckout').disabled,true,'checkout rechecks raw egg availability');
eggStock.eggStockAvailable=extraEggStock.eggStockAvailable=10;
refresh();await tick();
assert.equal(d.getElementById('counterCheckout').disabled,false);
const drink=(id,name,productId,surcharge=0)=>({id,productId,name_ru:name,unit:'ml',amount:500,
  portions:1,availablePortions:6,priceVnd:40000,surchargeVnd:surcharge});
const combo={id:'combo',name_ru:'Комбо',sku:'UMMA-COMBO-COUNTER',price_vnd:100000,
  comboConfiguration:{mode:'fixed',basePriceVnd:100000,fixed:[],
    groups:[{id:'drink',kind:'drink',defaultId:'ayran',options:[
      drink('ayran','Айран','ayran'),drink('compote','Компот','compote',5000)
    ]}],extras:[drink('extra-ayran','Айран','ayran',40000)]}};
dishes.push(combo);
stock.push(combo);
refresh();await tick();
card('combo').querySelector('[data-pos-add]').click();
assert.equal(dishDialog.open,true);
assert.equal(dishDialog.querySelector('select'),null,'combo uses the customer controls');
dishDialog.querySelector('[data-combo-choice="drink"][value="compote"]').click();
const comboExtra=dishDialog.querySelector('[data-combo-extra="extra-ayran"]');
comboExtra.parentElement.querySelector('[data-combo-step="1"]').click();
assert.equal(comboExtra.value,'1');
assert.match(dishDialog.querySelector('[data-combo-submit]').textContent,/145\s*000/);
dishDialog.close();
card('combo').querySelector('[data-pos-open]').click();
assert.equal(dishDialog.querySelector('[data-combo-choice="drink"]:checked').value,'compote');
assert.equal(dishDialog.querySelector('[data-combo-extra="extra-ayran"]').value,'1');
dishDialog.querySelector('[data-combo-submit]').click();
assert.equal(dishDialog.open,false);
d.querySelector('[data-pos-combo-edit]').click();
assert.equal(dishDialog.querySelector('[data-combo-choice="drink"]:checked').value,'compote');
assert.equal(dishDialog.querySelector('[data-combo-extra="extra-ayran"]').value,'1');
dishDialog.querySelector('[data-combo-submit]').click();
d.getElementById('counterCheckout').click();
d.querySelector('[data-counter-method=cash]').click();
d.getElementById('posCash').value='265000';
d.getElementById('posForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
await tick();
assert.deepEqual(created.items,[{productId:'eggs',quantity:1},
 {productId:'eggs',quantity:1,comboSelection:{extraEggs:4},expectedUnitPriceVnd:80000},
 {productId:'combo',quantity:1,comboSelection:{choices:{drink:'compote'},extras:{'extra-ayran':1}},expectedUnitPriceVnd:145000}]);
w.close();
console.log('PASS counter stock: same public availability, reserved future capacity, Nha Trang date/time, mixed ready/preorder checkout, cash settlement, confirmed early handover, live refresh and cart preservation.');
