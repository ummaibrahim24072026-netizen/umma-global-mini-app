const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
for(const f of ['js/cafe/connect-realtime.js','js/cafe/kitchen-live.js','js/cafe/web-operations.js']) new vm.Script(fs.readFileSync(f,'utf8'),{filename:f});
for(const f of ['menu/index.html','index.html','staff.html']){
 const html=fs.readFileSync(f,'utf8');
 for(const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)){
  if(/\bsrc=|type=["'](?:application\/ld\+json|application\/json)["']/.test(m[1]))continue;
  new vm.Script(m[2],{filename:f});
 }
}
const mkEvents=()=>{const events=new Map();return {addEventListener(n,f){events.set(n,[...(events.get(n)||[]),f]);},dispatchEvent(e){for(const f of events.get(e.type)||[])f(e);}}};
let ws;class FakeSocket{constructor(){ws=this;this.readyState=0;}send(){}close(){this.readyState=3;this.onclose?.();}}
let now=100000,updates=0;const doc={...mkEvents(),hidden:false,currentScript:{hasAttribute:()=>true,dataset:{}}};const win={...mkEvents()};const ctx={document:doc,window:win,navigator:{onLine:true},WebSocket:FakeSocket,Event:class{constructor(type){this.type=type;}},setTimeout:()=>1,clearTimeout(){},setInterval:()=>1,clearInterval(){}};
vm.runInNewContext(fs.readFileSync('js/cafe/connect-realtime.js','utf8'),ctx);
assert.equal(win.ummaFulfillmentRealtime.ready(),false);
ws.readyState=1;ws.onopen();assert.equal(win.ummaFulfillmentRealtime.ready(),false);
ws.onmessage({data:JSON.stringify({topic:'realtime:umma-fulfillment',event:'phx_reply',payload:{status:'ok'}})});
assert.equal(win.ummaFulfillmentRealtime.ready(),true);
doc.hidden=true;assert.equal(win.ummaFulfillmentRealtime.ready(),false);doc.hidden=false;
ws.close();assert.equal(win.ummaFulfillmentRealtime.ready(),false);
function intervalCases(path,marker,end,context,steps){
 const code=fs.readFileSync(path,'utf8');const begin=code.indexOf(marker);const finish=code.indexOf(end,begin);
 assert.ok(begin>=0&&finish>begin);let timer=[];const env={...context,Date:{now:()=>now},setInterval:fn=>timer.push(fn)};
 vm.runInNewContext(code.slice(begin,finish),env);steps(env,timer);
}
intervalCases('menu/index.html','// Frequent checks while ordering','function resumeCatalog()',{
 cart:new Map(),lastAvailabilityPoll:now,$:()=>({open:false}),refreshAvailability(){updates++}
},(e,t)=>{updates=0;now+=5000;t[0]();assert.equal(updates,0);now+=10000;t[0]();assert.equal(updates,1);e.lastAvailabilityPoll=now;e.cart.set('a',1);now+=5000;t[0]();assert.equal(updates,2);});
intervalCases('js/cafe/web-operations.js','// Reconcile immediately on real changes','document.addEventListener(\'umma:fulfillment-realtime\'',{
 document:mkEvents(),window:{...mkEvents(),ummaFulfillmentRealtime:{ready:()=>true}},cart:new Map(),lastStockFetchAt:now,lastCounterFetchAt:now,counterView:'sale',refreshStock(){updates++},refreshCounterOrders(opt){assert.equal(opt.background,true);updates++}
},(e,t)=>{updates=0;now+=5000;t[0]();t[1]();assert.equal(updates,0);now+=5000;t[1]();assert.equal(updates,1);e.lastCounterFetchAt=now;e.counterView='payment';now+=5000;t[1]();t[0]();assert.equal(updates,3);e.lastCounterFetchAt=now;e.counterView='sale';e.window.ummaFulfillmentRealtime.ready=()=>false;now+=5000;t[1]();assert.equal(updates,4);});
const k=fs.readFileSync('js/cafe/kitchen-live.js','utf8'),start=k.indexOf('  function start(){'),finish=k.indexOf('  const refreshVisible=',start);
let tick,connected=true;updates=0;const kitchen={document:{hidden:false},window:{setInterval(fn){tick=fn;return 1;},ummaFulfillmentRealtime:{ready:()=>connected},ummaKitchen:{refresh(){updates++;}}},timer:null,lastPollingRefresh:0,isKitchenQueue:()=>false,visible:()=>true,Date:{now:()=>now}};
vm.runInNewContext(k.slice(start,finish)+'\nstart();',kitchen);tick();assert.equal(updates,1);now+=2000;tick();assert.equal(updates,1);now+=4000;tick();assert.equal(updates,2);connected=false;now+=2000;tick();assert.equal(updates,3);
console.log('PASS: syntax, realtime join/disconnect, public menu idle/active, counter payment and offline fallback, kitchen fallback');
