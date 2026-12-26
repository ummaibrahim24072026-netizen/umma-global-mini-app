import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const read=p=>readFileSync(p,'utf8');
{
 let now=Date.parse('2026-12-24T03:00:00Z'), requests=[], updates=[], unavailable=true, networkDown=false;
 const bad={id:'missing-guest',requestKey:'old-key',status:'pending',paymentStatus:'pending'};
 const good={id:'live-guest',requestKey:'new-key',status:'pending',paymentStatus:'pending'};
 let receipts=[bad,good];
 const window={setInterval(){}};const banner={textContent:''};
 const retryButton={hidden:true};const document={hidden:false,addEventListener(){},getElementById(id){assert.ok(['syncState','retryGuestStatus'].includes(id));return id==='syncState'?banner:retryButton;}};
 const source=read('js/cafe/public-menu-extras.js');
 const exportLine='window.ummaGuestExtras={receipt,convert,formatForeign,clearReceipt(){order=null;context=null;}};';
 assert.ok(source.includes(exportLine));
 vm.runInNewContext(source.replace(exportLine,exportLine+`window.TEST={poll,setContext:(value,ctx)=>{order=value;context=ctx;}};`),{
  window,document,Date:class extends Date{static now(){return now;}},AbortSignal,
  fetch:async (_url,options)=>{const {orderId}=JSON.parse(options.body);requests.push(orderId);
   if(orderId===bad.id&&unavailable)return new Response(JSON.stringify({ok:false}),{status:404});
   if(orderId===good.id&&networkDown)throw Error('network');
   return new Response(JSON.stringify({ok:true,order:{id:orderId,status:'confirmed',paymentStatus:'pending'}}));
  },
 });
 const ctx={API:'https://qa.invalid/',receiptsToRefresh:()=>receipts,t:s=>s,updated:r=>updates.push(r.id)};
 window.TEST.setContext(bad,ctx);
 await window.TEST.poll();assert.deepEqual(requests,['missing-guest','live-guest']);assert.equal(bad.paymentStatus,'pending');assert.match(banner.textContent,/Не оплачивайте повторно/);
 for(let i=0;i<19;i++){now+=3000;await window.TEST.poll();}
 assert.equal(requests.filter(x=>x===bad.id).length,1,'404 must not retry every three seconds');
 assert.equal(requests.filter(x=>x===good.id).length,20,'healthy receipts are unaffected');
 now+=3000;await window.TEST.poll();assert.equal(requests.filter(x=>x===bad.id).length,2);
 unavailable=false;now+=60000;await window.TEST.poll();assert.equal(bad.status,'pending','second failure sets a longer delay');
 now+=60000;await window.TEST.poll();assert.equal(bad.status,'confirmed');assert.equal(bad.paymentStatus,'pending');assert.ok(updates.includes(bad.id));assert.equal(banner.textContent,'','successful recovery clears the retry warning');
 now+=3000;await window.TEST.poll();assert.equal(requests.filter(x=>x===bad.id).length,4,'success must restore normal polling');
 networkDown=true;now+=3000;await window.TEST.poll();const prior=requests.filter(x=>x===good.id).length;
 now+=3000;await window.TEST.poll();assert.equal(requests.filter(x=>x===good.id).length,prior,'network failures are also bounded');
 networkDown=false;now+=3000;await window.TEST.poll();assert.equal(requests.filter(x=>x===good.id).length,prior+1);
 receipts=[good];await window.TEST.poll();assert.equal(bad.paymentStatus,'pending');
 console.log('PASS guest tracking: per-receipt 404/network backoff, independent receipts, retry recovery, unchanged payment state');
}
{
 let now=Date.parse('2026-12-26T02:00:00Z'), calls=0, unavailable=true, updates=0;
 const data=new Map(), receipt={id:'qa-old-order',requestKey:'qa-receipt-secret',status:'pending',paymentStatus:'pending'};
 const localStorage={getItem:key=>data.get(key)||null,setItem:(key,value)=>data.set(key,value)};
 const source=read('js/cafe/public-menu-extras.js'),exportLine='window.ummaGuestExtras={receipt,convert,formatForeign,clearReceipt(){order=null;context=null;}};';
 function browser(){
  const window={setInterval(){}},banner={textContent:''},button={hidden:true};
  vm.runInNewContext(source.replace(exportLine,exportLine+'window.TEST={poll,setContext:(value,ctx)=>{order=value;context=ctx;},showReceiptRetry,unavailableReceipt};'),{
   window,document:{hidden:false,addEventListener(){},getElementById:id=>id==='syncState'?banner:button},localStorage,
   Date:class extends Date{static now(){return now;}},AbortSignal,
   fetch:async()=>{calls++;return unavailable?new Response(JSON.stringify({ok:false}),{status:404}):new Response(JSON.stringify({ok:true,order:{id:receipt.id,status:'confirmed',paymentStatus:'pending'}}));}
  });
  window.TEST.setContext(receipt,{API:'https://qa.invalid/',receiptsToRefresh:()=>[receipt],t:s=>s,updated:()=>updates++});
  return {test:window.TEST,banner,button};
 }
 let ui=browser();await ui.test.poll();assert.equal(calls,1);
 now+=30000;ui=browser();await ui.test.poll();assert.equal(calls,1,'reload retains 404 cooldown');
 now+=30000;await ui.test.poll();assert.equal(calls,2);
 now+=120000;await ui.test.poll();assert.equal(calls,3);
 now+=3600000;ui=browser();await ui.test.poll();assert.equal(calls,3,'three 404 responses pause automatic polling');
 assert.equal(receipt.paymentStatus,'pending');assert.ok([...data.values()].every(x=>!x.includes(receipt.requestKey)));
 unavailable=false;
 await ui.test.poll(receipt);assert.equal(calls,4);assert.equal(receipt.status,'confirmed');assert.equal(receipt.paymentStatus,'pending');
 assert.equal(ui.test.unavailableReceipt(receipt),null);assert.equal(updates,1);
 now+=3000;await ui.test.poll();assert.equal(calls,5);
 console.log('PASS persistent per-receipt 404 cap across page reloads; manual refresh recovers without payment mutation or stored credentials.');
}
{
 let now=Date.parse('2026-12-24T03:05:00Z'), calls=0, up=true;
 const quoteSource='<h1>United States Dollar / Vietnamese dong</h1><span jsname="Pdsbrc"><span>25,801.5244</span></span><div>Dec 24, 3:00:00 AM UTC</div>';
 const rates=vm.runInNewContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/ruble-rate.ts').replace(/^export /gm,''))+';({googleCashQuote})',{
  Date:class extends Date{static now(){return now;}},AbortSignal,fetch:async()=>{calls++;return new Response(up?quoteSource:'unavailable',{status:up?200:503});},
 });
 const first=await rates.googleCashQuote('USD');assert.equal(first.vndPerUnit,25801.5244);assert.equal(first.quotedAt,'2026-12-24T03:00:00.000Z');
 now+=301000;up=false;const cached=await rates.googleCashQuote('USD');assert.equal(cached.quotedAt,first.quotedAt);assert.equal(cached.vndPerUnit,first.vndPerUnit);const previous=calls;
 now+=1000;await rates.googleCashQuote('USD');assert.equal(calls,previous,'short outage cooldown avoids retry storm');
 now=Date.parse('2026-12-25T03:00:00Z');assert.equal(await rates.googleCashQuote('USD'),null,'expired quote must never be reused');
 console.log('PASS foreign cash: verified recent quote reused on provider outage, real timestamp retained, expired quote blocked');
}

{
 // Reproduce the real mismatch: public quote had a valid backup while staff
 // attempted a Google-only conversion and got COUNTER_KZT_RATE.
 const read=p=>readFileSync(p,'utf8');
 const baseTime=Date.parse('2026-12-25T11:36:00Z');
 let now=baseTime, backup=true, google=false, requests=[], rpcCalls=[], handler;
 const backupTime=Date.parse('2026-12-25T00:02:31Z');
 const context=vm.createContext({
  Date:class extends Date{static now(){return now;}},AbortSignal,Response,
  setTimeout:(fn,ms)=>setTimeout(fn,ms).unref(),
  fetch:async url=>{
   requests.push(url);
   if(url.includes('open.er-api.com'))return new Response(JSON.stringify({
    result:'success',base_code:'USD',time_last_update_unix:backupTime/1000,
    rates:{VND:25000,KZT:500,RUB:80}
   }),{status:backup?200:503});
   if(google && url.includes('KZT-VND'))return new Response('<h1>Kazakhstani Tenge / Vietnamese dong</h1><span jsname="Pdsbrc"><span>55</span></span><div>Dec 25, 11:35:00 AM UTC</div>');
   return new Response('unavailable',{status:503});
  },
  Deno:{serve:fn=>{handler=fn;},env:{get:()=> 'qa only'}},
  createClient:()=>({rpc:async(name,args)=>{
   assert.equal(name,'cafe_counter_foreign_payment');
   rpcCalls.push(args);
   if(['create','switch'].includes(args.p_action)&&['kaspi','tenge'].includes(args.p_args.method)&&!args.p_args.vndPerKzt)return {error:{message:'COUNTER_KZT_RATE'}};
   if(['create','switch'].includes(args.p_action)&&['sber','rub'].includes(args.p_args.method)&&!args.p_args.vndPerRub)return {error:{message:'COUNTER_RATE'}};
   return {data:{ok:true,paymentStatus:'pending',payment:{amount:2500}}};
  }}),
  verifyWebStaffSession:async()=>17,console
 });
 vm.runInContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/ruble-rate.ts').replace(/^export /gm,'')),context);
 vm.runInContext(stripTypeScriptTypes(read('supabase/functions/cafe-counter-payment/index.ts').replace(/^import .*;\n/gm,'')),context);
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 const req=body=>handler(new Request('https://qa.invalid',{method:'POST',body:JSON.stringify(body)}));
 const create=method=>({action:'create',locationId:id,method,requestKey:key,items:[{productId:id,quantity:1}],initData:'qa'});
 let guestHandler;
 vm.runInNewContext(stripTypeScriptTypes(read('supabase/functions/cafe-guest-order/index.ts').replace(/^import .*;\n/gm,'')),{
  Deno:{serve:fn=>{guestHandler=fn;},env:{get:()=> 'qa only'}},createClient:()=>({}),URL,Response,
  paymentQuote:vm.runInContext('paymentQuote',context),console
 });
 const publicResponse=await guestHandler(new Request('https://qa.invalid?paymentQuote=kaspi'));
 assert.equal(publicResponse.status,200);
 const publicQuote=await publicResponse.json();
 assert.equal(publicQuote.ok,true);
 assert.equal(publicQuote.source,'ExchangeRate-API');
 assert.equal(publicQuote.quotedAt,new Date(backupTime).toISOString());
 assert.equal(publicQuote.vndPerUnit,50);
 const result=await req(create('kaspi'));
 assert.equal(result.status,201);
 assert.equal((await result.json()).paymentStatus,'pending');
 assert.equal(rpcCalls.at(-1).p_args.vndPerKzt,50);
 assert.equal(rpcCalls.at(-1).p_args.quotedAt,new Date(backupTime).toISOString());
 assert.equal(rpcCalls.at(-1).p_args.verified,false);
 const switched=await req({action:'switch',method:'tenge',orderId:id,expectedMethod:'cash',initData:'qa'});
 assert.equal(switched.status,200);
 assert.equal(rpcCalls.at(-1).p_args.vndPerKzt,50);
 assert.equal((await req(create('sber'))).status,201);
 assert.equal(rpcCalls.at(-1).p_args.vndPerRub,312.5);
 assert.equal((await req(create('rub'))).status,201);
 assert.equal(rpcCalls.at(-1).p_args.vndPerRub,312.5);
 now+=301000;backup=false;google=true;
 const primary=await vm.runInContext("paymentQuote('kaspi')",context);
 assert.equal(primary.source,'Google Finance');
 assert.equal(primary.vndPerUnit,55);
 assert.equal((await req(create('kaspi'))).status,201);
 assert.equal(rpcCalls.at(-1).p_args.vndPerKzt,55);
 now+=73*3600000;google=false;
 const failed=await req(create('kaspi'));
 assert.equal(failed.status,409,'Do not generate payment using expired quote');
 assert.equal(rpcCalls.at(-1).p_args.vndPerKzt,undefined);
 assert.equal(rpcCalls.at(-1).p_args.quotedAt,undefined);
 assert.match((await failed.json()).error,/Курс тенге недоступен/);
 assert.ok(requests.some(url=>url.includes('open.er-api.com')));
 console.log('PASS staff/guest shared FX: Google unavailable, verified backup Kaspi/Tenge and Sber/RUB create/switch, Google priority restored, expired quote blocked, no auto-payment');
}

{
 let handler;
 const location = 'e22788bd-4734-4b3a-911e-ba103d52617a';
 const products = [
  {id:'6026b30e-040b-4999-a07f-a8dfde30ac54'},
  {id:'06d3b549-3479-4d74-a2bc-c94e5638c1d0'},
  {id:'ab7cd028-c756-46a8-8878-ae9e42b375fa'},
  {id:'54b97511-2ac5-4a28-98c7-637860b133f1',price_vnd:120000},
  {id:'e8db66e6-fd7b-4ac7-b448-8267dcaa19c4',price_vnd:160000},
  {id:'replacement-row',sku:'UMMA-CAFE-SHASHLIK-LAMB-PLATE'},
  {id:'df44f4ea-6dcb-44a9-ac9c-da927ae0bb42',sku:'UMMA-CAFE-GRILLED-CHICKEN-WINGS',price_vnd:160000},
 ];
 const catalog = {ok:true,products,stockChecksPaused:false};
 const source = readFileSync('supabase/functions/cafe-guest-order/index.ts','utf8');
 vm.runInNewContext(stripTypeScriptTypes(source.replace(/^import .*;\n/gm,'')),{
  Deno:{serve:fn=>{handler=fn;},env:{get:()=> 'qa only'}},
  createClient:()=>({rpc:async(name,args)=>{
   assert.equal(name,'cafe_ready_catalog');
   assert.equal(args.p_location,location);
   return {data:catalog};
  }}),URL,Response,
 });
 const url = 'https://qa.invalid?catalog=1';
 const response = await handler(new Request(url));
 assert.equal(response.headers.get('cache-control'),'no-store');
 assert.deepEqual(await response.json(),{...catalog,products:products.slice(-1)});
 const counterResponse = await handler(new Request(url+'&location='+location));
 assert.deepEqual(await counterResponse.json(),catalog);
 console.log('PASS customer availability omits counter-only dishes with or without SKU and keeps the public wings');
}
