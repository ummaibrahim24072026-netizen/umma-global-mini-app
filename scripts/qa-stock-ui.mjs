import {JSDOM} from 'jsdom';import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';import assert from 'node:assert/strict';
const tick=()=>new Promise(r=>setTimeout(r,20));const html=readFileSync('staff.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');
const dom=new JSDOM(html,{runScripts:'outside-only',url:'https://qa.invalid/staff.html'}),w=dom.window,d=w.document;w.AbortSignal=AbortSignal;w.ummaStaffAuth={actorId:()=>100,credential:()=> 'web:'+'a'.repeat(64)};w.scrollTo=()=>{};
const rows=[{id:'bread',name:'Лепёшка UMMA',quantity:10,reserved:2,available:8,confirmed:true,state:'ready'},{id:'porridge',name:'Манная каша',quantity:0,reserved:0,available:0,confirmed:false,state:'preparing'}];let writes=[],fail=true,stockVisible=false,failLoad=false;
w.fetch=async(u,o)=>{const b=JSON.parse(o.body);if(b.action==='stockList'&&failLoad){failLoad=false;throw Error('offline');}if(b.action==='setSale'){writes.push(b);const p=rows.find(x=>x.id===b.details.productId);assert.equal(b.details.expectedQuantity,p.quantity);assert.equal(b.details.expectedReserved,p.reserved);if('quantity' in b.details){p.quantity=b.details.quantity;p.available=p.quantity-p.reserved;}if('enabled' in b.details)p.saleEnabled=b.details.enabled;p.saleRevision=String(Number(p.saleRevision||0)+1);}if(b.action==='stockVisibility'){writes.push(b);stockVisible=b.enabled;}if(b.action==='stockPlan'){writes.push(b);for(const x of b.items){const p=rows.find(p=>p.id===x.productId);if(b.mode==='plan'){p.plannedQuantity=x.quantity;p.plannedReadyAt=x.readyAt;p.planRevision='11111111-1111-4111-8111-111111111111';}if(b.mode==='finish'){p.quantity+=x.quantity;p.available+=x.quantity;p.plannedQuantity=0;p.planRevision=null;p.plannedReadyAt=null;}}}if(b.action==='stockAdjust'){writes.push(b);if(fail){fail=false;throw Error('lost response');}for(const x of b.items){const p=rows.find(p=>p.id===x.productId);if(b.mode==='add'){p.quantity+=x.quantity;p.available+=x.quantity;p.confirmed=true;p.state='ready';}}}return new Response(JSON.stringify({ok:true,products:rows,stockVisible}));};
w.eval(readFileSync('js/cafe/ready-stock.js','utf8'));d.dispatchEvent(new w.CustomEvent('umma:staff-ready',{detail:{user:{role:'super_admin'},locations:[{id:'cafe',name:'HALAL UMMA'}]}}));d.dispatchEvent(new w.CustomEvent('umma:staff-tab',{detail:'portions'}));await tick();await tick();assert.equal(d.getElementById('readyStockPanel').hidden,false);assert.equal(d.querySelectorAll('.ready-stock-row').length,2);
d.getElementById('readyStockMode').value='add';d.getElementById('readyStockMode').dispatchEvent(new w.Event('change'));d.querySelector('[data-stock-qty="porridge"]').value='10';d.getElementById('readyStockForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.match(d.getElementById('readyStockNotice').textContent,/не добавится дважды/);d.getElementById('readyStockForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();assert.equal(writes.length,2);assert.equal(writes[0].requestKey,writes[1].requestKey);assert.equal(rows[1].available,10);assert.equal(w.localStorage.getItem('umma:ready-stock-pending:100:cafe'),null);
// Plan next batch in Nha Trang wall time, preserve ready food, then receive the actual yield.
d.querySelector('[data-stock-view="plan"]').click();
const planQty=d.querySelector('[data-plan-qty="porridge"]'),planAt=d.querySelector('[data-plan-at="porridge"]');planQty.value='12';planQty.dispatchEvent(new w.Event('input',{bubbles:true}));planAt.value='2026-11-04T18:30';planAt.dispatchEvent(new w.Event('input',{bubbles:true}));d.getElementById('readyStockForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
assert.equal(writes[2].action,'stockPlan');assert.equal(writes[2].items[0].readyAt,'2026-11-04T18:30:00+07:00');assert.equal(writes[2].items[0].revision,null);assert.equal(rows[1].available,10);assert.equal(rows[1].plannedQuantity,12);assert.match(d.getElementById('readyStockProducts').textContent,/18:30/);
// A deterministic render of the actual stock form, using synthetic data only.
d.getElementById('webLogin').hidden=true;d.getElementById('webWorkspace').hidden=false;d.getElementById('webPos').hidden=true;d.getElementById('webAdmin').hidden=true;d.getElementById('cafeKitchenPage').hidden=true;d.getElementById('readyStockPanel').open=true;d.querySelector('[data-web-tab="admin"]').hidden=false;d.querySelector('[data-web-tab="portions"]').setAttribute('aria-current','true');d.body.dataset.workspace='portions';d.getElementById('webIdentity').textContent='Кухня · тестовые данные';
mkdirSync('preview-dist',{recursive:true});writeFileSync('preview-dist/plan.html',dom.serialize());const yieldInput=d.querySelector('[data-plan-qty="porridge"]');yieldInput.value='11';yieldInput.dispatchEvent(new w.Event('input',{bubbles:true}));d.querySelector('[data-plan-action="finish"]').click();await tick();assert.equal(rows[1].available,21);assert.equal(rows[1].plannedQuantity,0);assert.equal(writes[3].items[0].quantity,11);d.querySelector('[data-stock-view="ready"]').click();writeFileSync('preview-dist/stock.html',dom.serialize());cpSync('css','preview-dist/css',{recursive:true});cpSync('logo','preview-dist/logo',{recursive:true});
d.dispatchEvent(new w.CustomEvent('umma:staff-tab',{detail:'orders'}));assert.equal(d.getElementById('readyStockPanel').hidden,true);d.dispatchEvent(new w.CustomEvent('umma:staff-tab',{detail:'courier'}));assert.equal(d.getElementById('readyStockPanel').hidden,true);// The owner can turn on menu counts explicitly. Opening and recording stock leave the control off.
const visibility=d.getElementById('readyStockVisibilityToggle');
assert.equal(writes.some(write=>write.action==='stockVisibility'),false);
d.dispatchEvent(new w.CustomEvent('umma:staff-tab',{detail:'portions'}));
await tick();
assert.equal(visibility.textContent,'Включить наличие в меню');
visibility.click();
await tick();
assert.equal(writes.at(-1).enabled,true);
assert.equal(visibility.textContent,'Выключить наличие в меню');
visibility.click();
await tick();
assert.equal(writes.at(-1).enabled,false);

// A cashier can update a row directly; legacy items receive their own Add action.
Object.assign(rows[0],{quickEditable:true,saleEnabled:true,saleRevision:'0'});
const pos=d.getElementById('posLocation');
pos.replaceChildren(new w.Option('HALAL UMMA','cafe'));
const dialog=d.getElementById('counterStockDialog');
dialog.showModal=()=>{dialog.open=true;};
dialog.close=()=>{dialog.open=false;dialog.dispatchEvent(new w.Event('close'));};
d.dispatchEvent(new w.CustomEvent('umma:staff-ready',{detail:{
 user:{role:'employee'},locations:[{id:'cafe',name:'HALAL UMMA'}],
 assignments:[{location_id:'cafe',staff_role:'cashier',can_accept_payments:true}]
}}));
d.dispatchEvent(new w.CustomEvent('umma:staff-tab',{detail:'pos'}));
const openCounterStock=d.getElementById('counterStockOpen');
assert.equal(openCounterStock.hidden,false);
openCounterStock.click();
await tick();
assert.equal(dialog.open,true);
assert.equal(d.getElementById('readyStockVisibilityToggle').hidden,true);
assert.equal(d.getElementById('readyStockModeLabel').hidden,true);
assert.equal(d.querySelector('[data-stock-state]'),null);
assert.equal(d.querySelector('.ready-stock-submit').hidden,true);
assert.equal(d.getElementById('readyStockRefresh').hidden,true);
const quickRow=()=>dialog.querySelector('[data-quick-row="bread"]');
assert.equal(quickRow().querySelector('[data-quick-set]').disabled,true);
quickRow().querySelector('[data-quick-step="1"]').click();await tick();await tick();
assert.equal(rows[0].quantity,11);assert.equal(writes.at(-1).details.quantity,11);
assert.equal(quickRow().querySelector('[data-quick-set]').disabled,true);
let qty=quickRow().querySelector('[data-quick-qty]');qty.value='15';qty.dispatchEvent(new w.Event('input',{bubbles:true}));
assert.equal(quickRow().querySelector('[data-quick-set]').disabled,false);
assert.equal(quickRow().querySelector('[data-quick-step="1"]').disabled,true);
quickRow().querySelector('[data-quick-set]').click();await tick();await tick();
assert.equal(rows[0].quantity,15);assert.equal(quickRow().querySelector('[data-quick-set]').disabled,true);
assert.equal(d.querySelector('.ready-stock-submit').hidden,true);
const search=d.getElementById('readyStockSearch');
search.value='каша';
search.dispatchEvent(new w.Event('input',{bubbles:true}));
assert.equal(dialog.querySelectorAll('[data-stock-qty]').length,1);
const legacy=dialog.querySelector('[data-stock-qty="porridge"]');legacy.value='4';legacy.dispatchEvent(new w.Event('input',{bubbles:true}));
dialog.querySelector('[data-legacy-add="porridge"]').click();
await tick();
assert.equal(writes.at(-1).mode,'add');
assert.equal(writes.at(-1).locationId,'cafe');
assert.deepEqual(writes.at(-1).items,[{productId:'porridge',quantity:4}]);
assert.match(d.getElementById('readyStockNotice').textContent,/выключен/);
assert.equal(d.querySelector('.ready-stock-submit').hidden,true);
assert.equal(d.getElementById('readyStockRefresh').hidden,true);
failLoad=true;w.dispatchEvent(new w.Event('online'));await tick();
assert.equal(d.getElementById('readyStockRefresh').hidden,false);
d.getElementById('readyStockRefresh').click();await tick();
assert.equal(d.getElementById('readyStockRefresh').hidden,true);
d.getElementById('counterStockClose').click();
assert.equal(dialog.open,false);
assert.equal(d.getElementById('readyStockPanel').hidden,true);
w.close();console.log('PASS kitchen stock/plan UI: VN timezone, preserved ready stock, plan save/actual yield; role/tab layout, quantity input, batch add, durable retry key, double-add protection, synthetic preview.');
