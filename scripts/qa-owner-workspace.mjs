import assert from 'node:assert/strict';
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
 receipts:[],history:[],batches:[],standards:[],menuLinks:[],norms:[],flows:[],recipes:[],reorder:[],
 sales:{portions:0,grossLineRevenue:0,knownCost:0,unpricedPortions:0},valuation:{knownValue:1000000,unpriced:0}};
const fixture=process.env.UMMA_OWNER_PREVIEW_DIR;
async function workspace(path='staff.html',role='super_admin'){
 const dom=new JSDOM(html,{url:'https://qa.invalid/'+path,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,d=w.document,requests=[];
 w.AbortSignal=AbortSignal;w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=()=>{};
 w.ummaStaffAuth={credential:()=> 'web:'+'a'.repeat(64),actorId:()=>20,setActor(){}};
 w.fetch=async(url,options)=>{
  const b=JSON.parse(options?.body||'{}');requests.push({url,...b});
  let result={ok:true};
  if(url.endsWith('cafe-menu'))result={ok:true,products:[],inventory:[],locations:places};
  else if(url.endsWith('cafe-manager-sales')){
   assert.equal(b.action,'report','This navigation test must not write financial data');
   result={ok:true,dailyCash:{openingVnd:554000,closingVnd:null,carryVnd:null,revision:0,canEdit:role==='super_admin'},orders:{total:2,paid:1,pending:1,cancelled:0},payments:[{id:'r1',order_id:'test',order_number:100,at:'2026-12-25T00:00:00Z',amount_vnd:120000,method:'cash'}],refunds:[]};
  }else if(b.action==='me')result={ok:true,user:{id:20,name:'QA Владелец',role},locations:places,assignments:[{location_id:'cafe',staff_role:role==='super_admin'?'manager':'cashier',can_accept_payments:true}]};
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
 for(const file of ['courier-desk','courier-workflow','kitchen','ready-stock','ingredients','umma-ai-draft','owner-manager','sales-overview','app-analytics','web-operations'])w.eval(read('js/cafe/'+file+'.js'));
 await settle();await settle();
 return {dom,w,d,requests};
}
function capture(d,name){
 if(!fixture)return;
 mkdirSync(fixture,{recursive:true});
 const banner=d.createElement('p');banner.textContent='Тестовый интерфейс · данные для проверки, не реальные операции';banner.style.cssText='margin:0;padding:4px 10px;background:#fff5db;color:#775720;font:10px system-ui';
 d.body.prepend(banner);writeFileSync(fixture+'/'+name+'.html',d.documentElement.outerHTML);banner.remove();
}
const owner=await workspace();
try{
 const {d,w,requests}=owner,$=id=>d.getElementById(id),click=selector=>d.querySelector(selector).click();
 assert.equal(d.body.dataset.workspace,'overview');
 assert.equal($('webOverview').dataset.ownerPage,'home');assert.equal($('ownerHome').hidden,false);
 assert.equal(requests.some(r=>r.action==='report'),false,'Home should not load full financial detail');
 assert.equal(requests.some(r=>r.action==='staffAppAnalytics'),false,'Analytics only loads when opened');
 assert.equal(d.querySelector('[data-owner-metric=payment]').textContent,'2');
 assert.match($('ownerSoldOutHint').textContent,/1/);
 d.dispatchEvent(new w.CustomEvent('umma:staff-inbox-counts',{detail:{unread:3}}));
 assert.equal($('ownerMoreUnread').textContent,'3');capture(d,'owner-home');
 $('ownerFinanceNav').click();await settle();
 assert.equal($('webOverview').dataset.ownerPage,'finance');
 assert.equal($('ownerHome').hidden,true);assert.equal($('webSalesReport').hidden,false);
 assert.equal($('webDailyCash').hidden,false);assert.match($('webDailyCashState').textContent,/ещё не подтверждено/);
 assert.equal(d.querySelector('.owner-payment-history').open,false);capture(d,'owner-finance');
 click('[data-owner-finance-view=sales]');assert.equal($('webSales').dataset.ownerFinanceView,'sales');
 click('[data-method=cash]');assert.equal(d.querySelector('.owner-payment-history').open,true);
 click('[data-owner-finance-view=cash]');$('webDailyCashEdit').click();assert.equal($('webDailyCashForm').hidden,false);
 assert.equal($('webDailyCashForm').elements.openingVnd.value,'554000');$('webDailyCashCancel').click();
 $('ownerMoreNav').click();await settle();assert.equal($('webOverview').dataset.ownerPage,'more');assert.equal($('ownerMore').hidden,false);capture(d,'owner-more');
 click('[data-owner-action=analytics]');await settle();assert.equal($('webOverview').dataset.ownerPage,'analytics');assert.ok(requests.some(r=>r.action==='staffAppAnalytics'));
 click('[data-web-tab=overview]');await settle();assert.equal($('webOverview').dataset.ownerPage,'home');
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
 assert.equal(root.querySelector('[data-warehouse-more]').open,false);capture(d,'owner-stock');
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
try{assert.equal(cashier.d.body.classList.contains('work-owner'),false);assert.equal(cashier.d.getElementById('ownerFinanceNav').hidden,true);assert.equal(cashier.d.getElementById('ownerMoreNav').hidden,true);assert.equal(cashier.d.body.dataset.workspace,'pos');}
finally{cashier.dom.window.close();}
console.log('PASS owner workspace: five destinations, on-demand reports, cash details, order filtering, manual and voice-draft entry, warehouse shortcuts, rare functions, branch scope, cashier unaffected; no writes.');
