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
 const document={hidden:false,addEventListener(){},getElementById(id){assert.equal(id,'syncState');return banner;}};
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
