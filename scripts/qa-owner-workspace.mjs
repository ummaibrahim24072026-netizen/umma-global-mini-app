import assert from 'node:assert/strict';
import {webcrypto} from 'node:crypto';
import {JSDOM} from 'jsdom';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
const read=p=>readFileSync(p,'utf8');
const html=read('staff.html').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const settle=()=>new Promise(resolve=>setTimeout(resolve,40));
const places=[{id:'cafe',name:'HALAL UMMA',ready_stock_enabled:true},{id:'cafe2',name:'Второе кафе',ready_stock_enabled:true}];
const dashboard={role:'owner',mode:'A',days:30,stock:[
 {id:'rice',name_ru:'Рис',base_unit:'kg',item_type:'raw_material',quantity:22,kitchen:2,unit_cost:25000,kitchen_cost:25000},
 {id:'onion',name_ru:'Лук',base_unit:'kg',item_type:'raw_material',quantity:5,kitchen:0,unit_cost:15000},
 {id:'manty',name_ru:'Манты',base_unit:'pcs',item_type:'finished_good',quantity:40,kitchen:0,unit_cost:7000}],
 receipts:[],history:[],batches:[],standards:[{id:'recipe-1',output_id:'manty',yield:4,version:1,approved_at:'2026-12-25T00:00:00Z',rows:[{itemId:'rice',quantity:1}]}],menuLinks:[],norms:[],flows:[],recipes:[],reorder:[],
 sales:{portions:0,grossLineRevenue:0,knownCost:0,unpricedPortions:0},valuation:{knownValue:1000000,unpriced:0}};
const fixture=process.env.UMMA_OWNER_PREVIEW_DIR;
async function workspace(path='staff.html',role='super_admin'){
 const dom=new JSDOM(html,{url:'https://qa.invalid/'+path,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,d=w.document,requests=[];
 w.AbortSignal=AbortSignal;Object.defineProperty(w,'crypto',{value:webcrypto});w.TextEncoder=TextEncoder;w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.ummaStaffAuth={credential:()=> 'web:'+'a'.repeat(64),actorId:()=>20,setActor(){}};
 w.fetch=async(url,options)=>{
  const b=JSON.parse(options?.body||'{}');requests.push({url,...b});
  let result={ok:true};
  if(url.endsWith('cafe-menu'))result={ok:true,products:[],inventory:[],locations:places};
  else if(url.includes('cafe-guest-order?catalog='))result={ok:true,products:[]};
  else if(url.endsWith('cafe-manager-sales')){
   if(b.action==='expenseCatalog')return Response.json({ok:true,locations:[{id:'cafe',name:'Тестовая точка'}]});
   if(b.action==='expenseList')return Response.json({ok:true,employees:[{id:'test-employee',name:'Тестовый сотрудник'}],expenses:[{id:'test-expense',date:b.from,category:'payroll',description:'Учебная запись',amount:100,paid:0}]});
   if(b.action==='expenseRate')return Response.json({ok:true,rate:1000});
   if(['expenseCreate','expenseWageCreate','expenseFixedWageCreate','expensePay'].includes(b.action))return Response.json({ok:true,id:'test-expense'});
   if(b.action==='companyReport')return Response.json({ok:true,units:[
     {key:'cafe:cafe',unit_id:'cafe',location_id:'cafe',name:'HALAL UMMA',kind:'cafe',active:true,sales_enabled:true,orders:50,order_value:5400000,paid:48,gross:5220000,qr:1685000,cash:3025000,transfer:300000,courier:120000,other:90000,refunded:20000},
     {key:'cafe:cafe2',unit_id:'cafe2',location_id:'cafe2',name:'Второе кафе',kind:'cafe',active:true,sales_enabled:true,orders:10,order_value:1000000,paid:10,gross:1000000,qr:600000,cash:400000,transfer:0,courier:0,other:0,refunded:0},
     {key:'market:m1',unit_id:'m1',location_id:'cafe',name:'UMMA Market',kind:'market',active:true,sales_enabled:true,orders:5,order_value:500000,paid:5,gross:500000,qr:400000,cash:100000,transfer:0,courier:0,other:0,refunded:0}],
     expenses:[{location_id:'cafe',name:'HALAL UMMA',purchases:500000,operating:100000,other:0},{location_id:'cafe2',name:'Второе кафе',purchases:200000,operating:0,other:0}],unallocatedReceipts:0,unallocatedRefunds:0,creditReceipts:0,unallocatedWholesale:0});
   assert.equal(b.action,'report','This navigation test must not write financial data');
   result={ok:true,dailyCash:{openingVnd:123000,closingVnd:null,carryVnd:null,revision:0,canEdit:role==='super_admin'},orders:{total:50,paid:48,pending:1,cancelled:1},payments:[
    ...Array.from({length:31},(_,i)=>({id:'cash'+i,order_id:'cash'+i,order_number:100+i,at:'2026-12-25T00:00:00Z',amount_vnd:i===30?25000:100000,method:'cash'})),
    ...Array.from({length:14},(_,i)=>({id:'qr'+i,order_id:'qr'+i,order_number:131+i,at:'2026-12-25T00:00:00Z',amount_vnd:i===13?125000:120000,method:'qr'})),
    {id:'transfer',order_id:'qr0',order_number:131,at:'2026-12-25T00:00:00Z',amount_vnd:300000,method:'transfer'},
    {id:'courier',order_id:'courier',order_number:145,at:'2026-12-25T00:00:00Z',amount_vnd:120000,method:'courier'},
    ...Array.from({length:2},(_,i)=>({id:'usdt'+i,order_id:'usdt'+i,order_number:146+i,at:'2026-12-25T00:00:00Z',amount_vnd:45000,method:'usdt'}))],refunds:[{id:'refund1',order_id:'test4',order_number:103,at:'2026-12-25T00:00:00Z',amount_vnd:20000}]};
   result.orders.order_value=5400000;
   result.orderRows=[{order_id:'paid',order_number:100,at:'2026-12-25T00:00:00Z',status:'completed',payment_status:'paid',total_vnd:100000,receipts:[{method:'cash',amount_vnd:100000}]},{order_id:'pending',order_number:200,at:'2026-12-25T00:00:00Z',status:'new',payment_status:'pending',total_vnd:200000,receipts:[]},{order_id:'cancelled',order_number:300,at:'2026-12-25T00:00:00Z',status:'cancelled',payment_status:'pending',total_vnd:300000,receipts:[]}];
  }else if(b.action==='me')result={ok:true,user:{id:20,name:'Владелец',role},locations:places,assignments:[{location_id:'cafe',staff_role:role==='super_admin'?'manager':'cashier',can_accept_payments:true}]};
  else if(b.action==='managerOverview')result={ok:true,metrics:{new:1,payment:2,ready:3,preparing:4,delivery:0,completed:5,cancelled:0},soldOut:['Манты']};
  else if(b.action==='dashboard')result={ok:true,data:{...dashboard,days:b.days,role:role==='super_admin'?'owner':'manager'}};
  else if(b.action==='suppliers')result={ok:true,data:{suppliers:[],alerts:[],canEdit:true,configured:false}};
  else if(b.action==='staffAppAnalytics')result={ok:true,daily:[{day:'2026-12-25',total:0,new:0,returning:0,regular:0}],installations:{total:0,period:0},uniqueVisitors:0,interests:[],activity:[]};
  else if(b.action==='list')result={ok:true,orders:[],staffRole:'manager',locationIds:places.map(l=>l.id),locations:places};
  else if(b.action==='staffList')result={ok:true,accounts:[]};
  else if(b.action==='stockList')result={ok:true,products:[]};
  else if(b.action==='post'||b.action==='saveDailyCash')throw Error('No writes in navigation QA');
  return Response.json(result);
 };
 for(const file of ['courier-desk','courier-workflow','kitchen','ready-stock','ingredients','umma-ai-draft','owner-manager','sales-overview','app-analytics','finance-expenses','company-finance','web-operations'])w.eval(read('js/cafe/'+file+'.js'));
 await settle();await settle();
 return {dom,w,d,requests};
}
function capture(d,name){
 if(!fixture)return;
 mkdirSync(fixture,{recursive:true});
 const banner=d.createElement('p');banner.textContent='ПРЕДПРОСМОТР · тестовые данные, не реальные операции';banner.style.cssText='margin:0;padding:4px 10px;background:#fff5db;color:#775720;font:10px system-ui';
 d.body.prepend(banner);writeFileSync(fixture+'/'+name+'.html',d.documentElement.outerHTML);banner.remove();
}
const recipe=await workspace('staff.html?work=stock&section=recipes');
try{const p=recipe.d.querySelector('.owner-cost-panel');assert.ok(p);assert.match(p.textContent,/Манты/);const card=p.querySelector('.owner-cost-item');assert.match(card.textContent,/6[\s,.]*250/);const fields=card.querySelectorAll('input');for(const [i,v] of ['2000','1000','500','250','15000'].entries()){fields[i].value=v;fields[i].dispatchEvent(new recipe.w.Event('input'));}assert.match(card.querySelector('.owner-cost-totals').textContent,/5[\s,.]*000/);}
finally{recipe.dom.window.close();}
const owner=await workspace();
try{
 const {d,w,requests}=owner,$=id=>d.getElementById(id),click=selector=>d.querySelector(selector).click();
 assert.equal(d.body.dataset.workspace,'overview');
 assert.equal($('webOverview').dataset.ownerPage,'home');assert.equal($('ownerHome').hidden,false);
 assert.equal(requests.filter(r=>r.action==='report').length,1,'Home loads today once');
 const amount=key=>d.querySelector('[data-owner-money='+key+']').textContent.replace(/[^0-9]/g,'');
 assert.equal(amount('gross'),'5220000');assert.equal(amount('qr'),'1685000');assert.equal(amount('bank'),'1985000');assert.equal(amount('cash'),'3025000');assert.equal(amount('transfer'),'300000');assert.equal(amount('courier'),'120000');assert.equal(amount('other'),'90000');
 assert.equal(amount('net'),'5200000');assert.equal(d.querySelector('[data-owner-money=orders]'),null);assert.equal(amount('paid'),'48','Separate payments for same order count once');
 assert.equal($('ownerRefundRow').hidden,false);
 assert.equal(requests.filter(r=>r.action==='report').length,1,'Single request on home');
 
 assert.equal(requests.some(r=>r.action==='staffAppAnalytics'),false,'Analytics only loads when opened');
 assert.equal(d.querySelector('[data-owner-metric=payment]').textContent,'2');
 assert.match($('ownerSoldOutHint').textContent,/1/);
 d.dispatchEvent(new w.CustomEvent('umma:staff-inbox-counts',{detail:{unread:3}}));
 assert.equal($('ownerMoreUnread').textContent,'3');capture(d,'owner-home');
 assert.equal($('controlPaid').textContent,'63');
 assert.equal($('controlPaid').parentElement.textContent,'Заказы с оплатой63');
 assert.equal(d.querySelector('[data-company-money=orders]').textContent,'65');assert.equal($('controlOrders').textContent,'65');assert.match($('controlOrderValue').textContent,/6[\s.]*900[\s.]*000/);
 assert.match($('companyUnits').textContent,/Заказов · 50 \/ с оплатой · 48/);
 $('ownerFinanceNav').click();await settle();
 assert.equal($('webOverview').dataset.ownerPage,'company');assert.equal($('companyReport').hidden,false);
 assert.equal(d.querySelector('[data-company-money=gross]').textContent.replace(/[^0-9]/g,''),'6720000');
 assert.equal(d.querySelector('[data-company-money=purchases]').textContent.replace(/[^0-9]/g,''),'700000');
 capture(d,'owner-company');
 const exp=$('financeExpenses');exp.open=true;await settle();
 const expNode=k=>exp.querySelector('[data-finance-'+k+']');
 expNode('location').value='cafe';expNode('location').onchange();await settle();
 const accrual=expNode('create');accrual.elements.employee.value='test-employee';accrual.elements.start.value='08:00';accrual.elements.end.value='16:00';accrual.elements.breakMinutes.value='30';
 await accrual.onsubmit({preventDefault(){}});await settle();
 assert.equal(requests.filter(r=>r.action==='expenseWageCreate').length,1);
 assert.equal(requests.filter(r=>r.action==='expensePay').length,0);
 expNode('rows').querySelector('button').click();
 const payment=expNode('pay');payment.elements.reference.value='Учебная квитанция';payment.elements.confirmed.checked=true;
 await payment.onsubmit({preventDefault(){}});await settle();
 assert.equal(requests.filter(r=>r.action==='expensePay').length,1);
 assert.match($('financeReadiness').textContent,/Прибыль пока не подтверждена/);
 capture(d,'owner-finance-expenses');
 exp.open=false;

 $('companyScope').value='market:m1';$('companyScope').dispatchEvent(new w.Event('change'));
 assert.equal(d.querySelector('[data-company-money=gross]').textContent.replace(/[^0-9]/g,''),'500000');
 assert.equal(d.querySelector('[data-company-money=purchases]').textContent,'—');
 $('companyScope').value='planned:kitchen';$('companyScope').dispatchEvent(new w.Event('change'));
 assert.equal(d.querySelector('[data-company-money=gross]').textContent,'—');
 $('companyScope').value='cafe:cafe';$('companyScope').dispatchEvent(new w.Event('change'));
 capture(d,'owner-company-cafe');
 [...$('companyUnits').querySelectorAll('button')].find(b=>b.textContent.includes('Заказы и оплаты')).click();await settle();
 assert.equal($('webOverview').dataset.ownerPage,'finance');
 assert.equal($('ownerHome').hidden,true);assert.equal($('webSalesReport').hidden,false);
 assert.equal(d.querySelector('[data-sales-order=total]').closest('div').hidden,false);assert.equal($('ownerPlacedOrders').hidden,false);assert.equal($('ownerPlacedList').children.length,3);$('ownerPlacedFilter').value='pending';$('ownerPlacedFilter').dispatchEvent(new w.Event('change'));assert.equal($('ownerPlacedList').children.length,1);assert.match($('ownerPlacedList').textContent,/№200/);$('ownerPlacedFilter').value='all';$('ownerPlacedFilter').dispatchEvent(new w.Event('change'));
 assert.equal($('ownerPeriodOrderCount'),null);
 assert.equal($('webSales').dataset.ownerFinanceView,'sales');capture(d,'owner-finance-sales');click('[data-owner-finance-view=cash]');assert.equal($('webDailyCash').hidden,false);assert.match($('webDailyCashState').textContent,/ещё не подтверждено/);
 assert.equal(d.querySelector('.owner-payment-history').open,false);capture(d,'owner-finance');
 click('[data-owner-finance-view=sales]');assert.equal($('webSales').dataset.ownerFinanceView,'sales');
 assert.match(d.querySelector('[data-method=cash]').textContent,/3[.\s]025[.\s]000/);assert.match(d.querySelector('[data-method=courier]').textContent,/120[.\s]000/);click('[data-method=cash]');assert.equal(d.querySelector('.owner-payment-history').open,true);
 click('[data-owner-finance-view=cash]');$('webDailyCashEdit').click();assert.equal($('webDailyCashForm').hidden,false);
 assert.equal($('webDailyCashForm').elements.openingVnd.value,'123000');$('webDailyCashCancel').click();
 click('[data-web-tab=stock]');await settle();assert.equal($('webOverview').dataset.ownerPage,'departments');capture(d,'owner-departments');
 $('ownerMoreNav').click();await settle();assert.equal($('webOverview').dataset.ownerPage,'more');assert.equal($('ownerMore').hidden,false);capture(d,'owner-more');
 click('[data-owner-action=analytics]');await settle();assert.equal($('webOverview').dataset.ownerPage,'analytics');assert.ok(requests.some(r=>r.action==='staffAppAnalytics'));
 click('[data-web-tab=overview]');await settle();assert.equal($('webOverview').dataset.ownerPage,'home');
 click('[data-owner-action=cash]');await settle();assert.equal($('webSales').dataset.ownerFinanceView,'cash');click('[data-web-tab=overview]');await settle();
 click('[data-owner-action=pos]');await settle();assert.equal(d.body.dataset.workspace,'pos');$('counterExit').click();await settle();assert.equal(d.body.dataset.workspace,'overview');
 click('[data-owner-action=orders][data-owner-order-filter=payment]');await settle();assert.equal(d.body.dataset.workspace,'orders');assert.equal(d.querySelector('[data-kitchen-filter=payment]').classList.contains('is-active'),true);
 click('[data-web-tab=overview]');click('[data-owner-action=messages]');assert.equal(d.body.dataset.workspace,'messages');
 click('[data-web-tab=overview]');$('ownerHomeAi').click();await settle();assert.equal(d.body.dataset.workspace,'stock');
 const root=$('webOwnerManager');assert.equal(root.querySelector('[data-umma-ai-assistant]').open,true);
 capture(d,'owner-ai');
 const command=root.querySelector('textarea');command.value='Поступило пять килограммов лука';
 root.querySelector('[data-umma-ai-assistant] form').dispatchEvent(new w.Event('submit',{cancelable:true}));
 await settle();assert.match(root.textContent,/Черновик/);assert.equal(requests.some(r=>r.action==='post'),false);
 // Discard an unsaved draft, never submit it.
 w.confirm=()=>true;
 root.querySelector('[data-warehouse-tab=purchases]').click();await settle();
 assert.equal(root.querySelector('[data-warehouse-tab=purchases]').getAttribute('aria-pressed'),'true');
 assert.match(root.textContent,/Оформить приход/);
 assert.ok([...root.querySelectorAll('.owner-purchases button')].some(b=>b.textContent==='Фото накладной'));
 root.querySelector('[data-warehouse-tab=ingredients]').click();await settle();
 assert.equal(root.querySelector('[data-warehouse-more]').open,false);root.querySelector('[data-umma-ai-assistant]').open=false;capture(d,'owner-stock');
 root.querySelector('[data-warehouse-more]').open=true;
 root.querySelector('[data-warehouse-tab=suppliers]').click();await settle();
 assert.ok(requests.some(r=>r.action==='suppliers'));
 assert.equal(requests.some(r=>['post','saveDailyCash'].includes(r.action)),false);
}finally{owner.dom.window.close();}
const deep=await workspace('staff.html?work=stock&section=batches&location=cafe2');
try{assert.equal(deep.d.body.dataset.workspace,'stock');assert.ok(deep.requests.some(r=>r.action==='dashboard'&&r.locationId==='cafe2'));assert.equal(deep.d.querySelector('[data-warehouse-tab=batches]').getAttribute('aria-pressed'),'true');}
finally{deep.dom.window.close();}
const voiceDeep=await workspace('staff.html?work=owner-manager');
try{assert.equal(voiceDeep.d.body.dataset.workspace,'stock');assert.equal(voiceDeep.d.getElementById('webWorkspace').hidden,false);assert.equal(voiceDeep.d.querySelector('[data-umma-ai-assistant]').open,true);}
finally{voiceDeep.dom.window.close();}
const cashier=await workspace('staff.html','employee');
try{assert.equal(cashier.d.body.classList.contains('work-owner'),false);assert.equal(cashier.d.getElementById('ownerFinanceNav').hidden,true);assert.equal(cashier.d.getElementById('ownerMoreNav').hidden,true);assert.equal(cashier.d.body.dataset.workspace,'pos');cashier.d.getElementById('ownerFinanceNav').click();const hiddenExpenses=cashier.d.getElementById('financeExpenses');hiddenExpenses.open=true;await settle();assert.equal(cashier.d.getElementById('ownerCompany').hidden,true);assert.equal(cashier.requests.some(r=>r.action?.startsWith('expense')),false);}
finally{cashier.dom.window.close();}
console.log('PASS owner workspace: five destinations, today’s payment summary, on-demand detailed reports, cash details, order filtering, manual and voice-draft entry, warehouse shortcuts, rare functions, branch scope, cashier blocked from expense API; owner create/pay requests checked against synthetic mocks.');
