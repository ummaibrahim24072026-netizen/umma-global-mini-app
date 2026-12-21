import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {PGlite} from '@electric-sql/pglite';
import {grabProgress, grabQuote, grabTimeline, grabDriverPhone} from '../supabase/functions/_shared/allingo.ts';

const db=new PGlite();
const id='00000000-0000-4000-8000-000000000001';
const cafe='00000000-0000-4000-8000-000000000002';
const quote='00000000-0000-4000-8000-000000000003';
const counter='00000000-0000-4000-8000-000000000004';
const lease='00000000-0000-4000-8000-000000000005';
const secondLease='00000000-0000-4000-8000-000000000006';
const appKey='0'.repeat(64);
const existingQuote='00000000-0000-4000-8000-000000000007';
await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema umma_private; grant usage on schema umma_private to service_role;
 create schema cron;
 create function cron.schedule(text,text,text) returns int language sql as 'select 1';
 create table locations(id uuid primary key, name text, address text, latitude numeric, longitude numeric, is_active boolean);
 create table cafe_orders(
   id uuid primary key,order_number bigint,source_module text,order_type text,dispatch_mode text,status text,
   payment_status text,preorder_waiting boolean,courier_telegram_id bigint,green_sm_stage text,
   green_sm_booking_id text,green_sm_tracking_url text,location_id uuid,created_via text,
   created_at timestamptz default now(),delivery_address text,customer_name text,customer_phone text,
   delivery_status text default 'waiting_courier',completed_at timestamptz,updated_at timestamptz,
   payment_method text default 'qr',payment_timing text default 'now',requires_prepayment boolean default false,
   total_vnd integer default 100000,paid_at timestamptz
 );
 create table cafe_payment_receipts(order_id uuid,location_id uuid,payment_method text,amount_vnd integer,
   receipt_status text,note text,payment_source text,collected_by_telegram_id bigint,
   constraint cafe_receipt_source check (payment_source='staff'));
 create function public.submit_cafe_guest_delivery_v4(uuid,text,uuid,jsonb,text,text,text,text,text,text,double precision,double precision,text)
 returns jsonb language plpgsql as $fn$
 declare p_location_id alias for $3; p_payment_method alias for $9;
  v_green_quote record;
 begin
  if p_payment_method='cash' then raise exception 'GREEN_COD_UNAVAILABLE'; end if;
  select 'grab'::text as grab_service_id into v_green_quote;
  if false then raise exception 'GREEN_QUOTE_REQUIRED';end if;
  return jsonb_build_array(case when p_payment_method='cash' then 'nearest' else 'manual' end,0,null);
 end
 $fn$;
 create table cafe_order_events(order_id uuid,actor_telegram_id bigint,from_status text,to_status text,note text);
 create table umma_private.cafe_green_quote_requests(
   request_key uuid primary key, location_id uuid, address text, latitude double precision, longitude double precision,
   expires_at timestamptz, confirmed_at timestamptz, confirmed_by bigint, green_cost_vnd integer, used_order_id uuid,
   markup_bps integer not null default 1500,
   customer_fee_vnd integer generated always as (green_cost_vnd + round(green_cost_vnd::numeric * markup_bps / 10000)::integer) stored,
   constraint cafe_green_quote_requests_check check ((green_cost_vnd is null and confirmed_at is null and confirmed_by is null) or
    (green_cost_vnd is not null and confirmed_at is not null and confirmed_by is not null))
 );
 create function public.cafe_green_quote_status(p_key uuid) returns jsonb language sql as $$
  select jsonb_build_object('quoteStatus',case when confirmed_at is null then 'pending' else 'confirmed' end,
    'deliveryFeeVnd',customer_fee_vnd)
  from umma_private.cafe_green_quote_requests where request_key=p_key
 $$;
 insert into locations values ('${cafe}','HALAL UMMA','Example cafe',12.2,109.1,true);
 insert into umma_private.cafe_green_quote_requests(request_key,location_id,address,latitude,longitude,expires_at)
 values ('${quote}','${cafe}','Example destination',12.24,109.19,now()+interval '10 minutes');
`);
const migration=await readFile(new URL('../supabase/migrations/20261215075939_cafe_grab_delivery.sql',import.meta.url),'utf8');
await db.exec(migration);
await db.exec(await readFile(new URL('../supabase/migrations/20261215085033_cafe_grab_tracking_timeline.sql',import.meta.url),'utf8'));
await db.query(`insert into umma_private.cafe_green_quote_requests
 (request_key,location_id,expires_at,confirmed_at,confirmed_by,green_cost_vnd)
 values ($1,$2,now()+interval '10 minutes',now(),1,19000)`,[existingQuote,cafe]);
await db.exec(await readFile(new URL('../supabase/migrations/20261215081727_cafe_delivery_fee_round_up.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../supabase/migrations/20261215085718_cafe_grab_contact.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../supabase/migrations/20261215091926_cafe_grab_delivery_payments.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../supabase/migrations/20261221112801_cafe_grab_contact_active_stages.sql',import.meta.url),'utf8'));
const value=async(sql,args=[]) => (await db.query(sql,args)).rows[0]?.value;
assert.equal(await value('select cafe_grab_quote_context($1) as value',[quote]),null);
await db.query("insert into umma_private.cafe_grab_locations values ($1,now()-interval '1 minute','0901234567',2,30,25,20,30000)",[cafe]);
const context=await value('select cafe_grab_quote_context($1) as value',[quote]);
assert.deepEqual(context.package,{weight:2,length:30,width:25,height:20});
const confirmed=await value('select cafe_grab_confirm_quote($1,19000,$2,$3) as value',[quote,'grab123',context.package]);
assert.deepEqual(confirmed,{quoteStatus:'confirmed',deliveryFeeVnd:22000});
assert.deepEqual(await value('select cafe_green_quote_status($1) as value',[existingQuote]),{quoteStatus:'confirmed',deliveryFeeVnd:21850});
for (const [carrierCost,fee] of [[20000,23000],[20001,24000]]) {
 const key=crypto.randomUUID();
 await db.query(`insert into umma_private.cafe_green_quote_requests
  (request_key,location_id,expires_at,confirmed_at,confirmed_by,green_cost_vnd)
  values ($1,$2,now()+interval '10 minutes',now(),1,$3)`,[key,cafe,carrierCost]);
 assert.equal((await value('select cafe_green_quote_status($1) as value',[key])).deliveryFeeVnd,fee);
}
assert.equal(await value('select has_function_privilege($1,$2,$3) as value',['anon','cafe_grab_claim(uuid)','EXECUTE']),false);

async function seed(orderId,source){
 await db.query(`insert into cafe_orders(id,order_number,location_id,source_module,order_type,dispatch_mode,status,payment_status,
  preorder_waiting,green_sm_stage,created_via,delivery_address,customer_name,customer_phone)
  values($1,100,$2,'cafe','delivery','manual','preparing','pending',false,'awaiting',$3,$4,'Test','0901234567')`,
  [orderId,cafe,source,'Example destination\nТочка доставки: 12.24, 109.19']);
 await db.query("update cafe_orders set status='ready' where id=$1",[orderId]);
 assert.equal(await value('select grab_delivery as value from cafe_orders where id=$1',[orderId]),null);
}
await seed(id,'customer');
await db.query('update umma_private.cafe_green_quote_requests set used_order_id=$1 where request_key=$2',[id,quote]);
await db.query("update cafe_orders set payment_status='paid' where id=$1",[id]);
const row=await value('select grab_delivery as value from cafe_orders where id=$1',[id]);
assert.equal(row.stage,'booking');
assert.match(row.shareKey,/^[a-f0-9]{64}$/);
await assert.rejects(db.query("update cafe_orders set green_sm_stage='booked' where id=$1",[id]),/Grab Express/);
const job=await value('select cafe_grab_claim($1) as value',[lease]);
assert.equal(job.maxPrice,19000);
assert.equal(job.payload.service_id,'grab123');
assert.equal(await value('select cafe_grab_claim($1) as value',[secondLease]),null);
assert.equal(await value('select cafe_grab_prepare($1,$2,$3,20000) as value',[id,lease,'grab123']),false);
assert.equal(await value('select cafe_grab_prepare($1,$2,$3,19000) as value',[id,lease,'grab123']),true);
assert.equal(await value('select cafe_grab_prepare($1,$2,$3,19000) as value',[id,lease,'wrong_service']),false);
assert.equal(await value('select cafe_grab_tracking($1) as value',[appKey]),null);
assert.equal(await value('select cafe_grab_contact($1) as value',[row.shareKey]),null);
await db.query("update umma_private.cafe_grab_jobs set provider_id=$2 where order_id=$1",[id,'ord_'+id]);
await db.query("update cafe_orders set grab_delivery=grab_delivery||jsonb_build_object('stage','assigned') where id=$1",[id]);
for(const stage of ['assigned','to_pickup','arrived','picked_up','to_destination','at_destination','pickup_retry','handover_retry']){
 await db.query("update cafe_orders set grab_delivery=grab_delivery||jsonb_build_object('stage',$2::text) where id=$1",[id,stage]);
 assert.equal(await value('select cafe_grab_contact($1) as value',[row.shareKey]),'ord_'+id,stage);
}
await db.query("update cafe_orders set grab_delivery=grab_delivery||jsonb_build_object('stage','assigned') where id=$1",[id]);
assert.equal(await value('select cafe_grab_contact($1) as value',[appKey]),null);
assert.equal(await value('select has_function_privilege($1,$2,$3) as value',['anon','cafe_grab_contact(text)','EXECUTE']),false);
await db.query("select cafe_grab_finish($1,$2,$3,$4,true,false,60)",[id,lease,'ord_'+id,{stage:'delivered',canUseManual:false,allingoUrl:'https://business.allingo.vn/track/ALG-FIXTURE-1',timeline:[{stage:'delivered',images:['https://cdn.allingo.vn/pod/fake/delivery.jpg']}]}]);
assert.equal(await value('select status as value from cafe_orders where id=$1',[id]),'completed');
assert.equal(await value('select count(*)::int as value from cafe_order_events where order_id=$1',[id]),1);
const tracking=await value('select cafe_grab_tracking($1) as value',[row.shareKey]);
assert.equal(tracking.stage,'delivered');
assert.equal(tracking.customer_phone,undefined);
assert.equal(await value('select cafe_grab_contact($1) as value',[row.shareKey]),null);
assert.equal(tracking.timeline[0].images[0],'https://cdn.allingo.vn/pod/fake/delivery.jpg');
assert.equal(tracking.allingoUrl,'https://business.allingo.vn/track/ALG-FIXTURE-1');

await seed(counter,'staff');
await db.query("update cafe_orders set payment_status='paid' where id=$1",[counter]);
const counterJob=await value('select cafe_grab_claim($1) as value',[secondLease]);
assert.equal(counterJob.maxPrice,30000);
assert.deepEqual(counterJob.payload.dropoff.location,{lat:12.24,lng:109.19});
await db.query("select cafe_grab_finish($1,$2,null,$3,true,true,60)",[counter,secondLease,{stage:'failed',canUseManual:true}]);
await db.query("update cafe_orders set green_sm_stage='booked' where id=$1",[counter]);
assert.equal(await value('select grab_delivery as value from cafe_orders where id=$1',[counter]),null);
const codOrder='00000000-0000-4000-8000-000000000010';
const codQuote='00000000-0000-4000-8000-000000000011';
await seed(codOrder,'customer');
await db.query("update cafe_orders set payment_method='cash',payment_timing='on_delivery',green_sm_stage=null,status='preparing' where id=$1",[codOrder]);
await db.query("insert into umma_private.cafe_green_quote_requests(request_key,location_id,address,latitude,longitude,expires_at) values($1,$2,'Example destination',12.24,109.19,now()+interval '10 minutes')",[codQuote,cafe]);
await db.query('select cafe_grab_confirm_quote($1,19000,$2,$3)',[codQuote,'grab123',context.package]);
await db.query('update umma_private.cafe_green_quote_requests set used_order_id=$1 where request_key=$2',[codOrder,codQuote]);
await db.query("update cafe_orders set status='ready' where id=$1",[codOrder]);
const codJob=await value('select cafe_grab_claim($1) as value',[lease]);
assert.equal(codJob.payload.cod_amount,100000);
const codView=await value('select grab_delivery as value from cafe_orders where id=$1',[codOrder]);
assert.ok(await value('select cafe_grab_tracking($1) as value',[codView.shareKey]));
await assert.rejects(db.query('update cafe_orders set total_vnd=123456 where id=$1',[codOrder]),/Grab Express/);
await db.query("update umma_private.cafe_grab_jobs set provider_id=$2 where order_id=$1",[codOrder,'ord_'+codOrder]);
for(let i=0;i<2;i++){
 await db.query("select cafe_grab_finish($1,$2,$3,$4,true,false,60)",[codOrder,lease,'ord_'+codOrder,{stage:'delivered',canUseManual:false}]);
}
assert.equal(await value("select count(*)::integer as value from cafe_payment_receipts where order_id=$1 and payment_source='delivery_provider' and amount_vnd=100000",[codOrder]),1);
assert.equal(await value('select payment_status as value from cafe_orders where id=$1',[codOrder]),'paid');
assert.equal(await value('select status as value from cafe_orders where id=$1',[codOrder]),'completed');
await db.close();

globalThis.Deno={env:{get:key=>key.endsWith('SECRET')?'sk_live_test_stub':'app_live_test_stub'}};
const requests=[];
globalThis.fetch=async (url,options)=>{
 requests.push([url,JSON.parse(options.body)]);
 if(url.endsWith('/token'))return Response.json({access_token:'mock-token',token_type:'Bearer',expires_in:3600});
 return Response.json({quotes:[
  {service_name:'Grab Express',service_id:'grab123',available:true,price:19000,currency:'VND'},
  {service_name:'Grab Bike 2H',service_id:'other',available:true,price:17000,currency:'VND'},
 ]});
};
assert.deepEqual(await grabQuote({pickup:{},dropoff:{},package:context.package}),{serviceId:'grab123',price:19000});
assert.equal(requests[1][1].delivery_payment_method,'credit');
assert.equal(requests[1][1].cod_amount,0);
assert.deepEqual(grabProgress({delivery:{status:'picked_up',driver_location:{lat:12.24,lng:109.19},partner_track_link:'https://grab.com.invalid/order'}}),{
 stage:'picked_up',latitude:12.24,longitude:109.19,trackingId:null,trackingUrl:null,allingoUrl:null,
});
assert.equal(grabProgress({status:'completed',delivery:{status:'returned'}}).stage,'returned');
console.log('PASS Grab Express guest and counter dispatch, fee cap, retry binding, delivery completion, private tracking and Green fallback.');

const timeline=grabTimeline({events:[
 {status:'courier_to_origin',scanned_at:'2026-12-15T07:01:00Z',phone:'private'},
 {status:'picked_up',scanned_at:'2026-12-15T07:10:00Z',images:['https://allingo.s3.ap-southeast-1.amazonaws.com/pod/fake/pickup.jpg','https://evil.example/pod.jpg','https://allingo.s3.ap-southeast-1.amazonaws.com.evil.example/pod.jpg']},
 {status:'completed',scanned_at:'2026-12-15T07:30:00Z',images:['https://allingo.s3.ap-southeast-1.amazonaws.com/pod/fake/delivery.jpg']},
]});
assert.deepEqual(timeline.map(e=>e.stage),['to_pickup','picked_up','delivered']);
assert.deepEqual(timeline[1].images,['https://allingo.s3.ap-southeast-1.amazonaws.com/pod/fake/pickup.jpg']);
assert.equal(timeline[0].phone,undefined);
assert.deepEqual(grabTimeline({events:[]},timeline),timeline);
assert.equal(grabProgress({delivery:{status:'courier_to_destination',driver_location:{lat:12.2,lng:109.1}}}).longitude,109.1);
assert.equal(grabProgress({delivery:{status:'deliver_failed'}}).stage,'handover_retry');

const html=await readFile(new URL('../delivery-tracking.html',import.meta.url),'utf8');
const js=await readFile(new URL('../js/delivery/grab-tracking.js',import.meta.url),'utf8');
const ui=new JSDOM(html,{runScripts:'outside-only',url:'https://umma.example/delivery-tracking.html'});
ui.window.eval(js);
const rendered={...tracking,timeline};
const document=ui.window.document;
document.getElementById('map').hidden=false;
assert.equal(ui.window.ummaGrabTracking.renderDetails(rendered,'ru'),false);
assert.equal(document.querySelector('iframe').hidden,true);
assert.equal(document.querySelectorAll('#grabTimeline img').length,2);
assert.match(document.querySelector('#grabTimeline').textContent,/Доставлено/);
const frame=document.getElementById('grabAllingoMap');
assert.equal(frame.hasAttribute('allowfullscreen'),true,'Google map can request fullscreen inside the provider iframe');
assert.match(frame.getAttribute('allow'),/fullscreen/);
const toggle=document.getElementById('grabTimelineToggle');
assert.equal(toggle.hidden,false);
assert.equal(toggle.getAttribute('aria-pressed'),'false','map is the default view');
toggle.click();
assert.equal(document.querySelector('.tracking').classList.contains('tracking--history'),true);
assert.equal(toggle.getAttribute('aria-pressed'),'true');
ui.window.ummaGrabTracking.renderDetails(rendered,'ru');
assert.equal(document.querySelector('.tracking').classList.contains('tracking--history'),true,'polling must not reset the selected view');
toggle.click();
assert.equal(document.querySelector('.tracking').classList.contains('tracking--history'),false);
assert.equal(frame.getAttribute('src'),null,'provider portal must never be embedded');
const officialGrab='https://express.grab.com/track/fixture';
const publicLink=new URL(ui.window.ummaGrabTracking.trackingLink({shareKey:'a'.repeat(64),trackingUrl:officialGrab,allingoUrl:tracking.allingoUrl}));
assert.equal(publicLink.href,officialGrab);
assert.equal(ui.window.ummaGrabTracking.trackingLink({shareKey:'a'.repeat(64)}),null);
assert.equal(ui.window.ummaGrabTracking.trackingLink({trackingUrl:'https://fake.grab.com.invalid/a',allingoUrl:tracking.allingoUrl}),null);
const staffCard=new JSDOM(ui.window.ummaGrabTracking.staffCard({trackingUrl:officialGrab}));
assert.equal(staffCard.window.document.querySelector('a').href,officialGrab);
assert.equal(staffCard.window.document.querySelector('[data-grab-copy]').dataset.grabCopy,officialGrab);
staffCard.window.close();
const photo=document.querySelector('#grabTimeline img');
ui.window.ummaGrabTracking.renderDetails(rendered,'ru');
assert.equal(photo,document.querySelector('#grabTimeline img'));
document.getElementById('map').hidden=true;
assert.equal(ui.window.ummaGrabTracking.renderDetails({...rendered,allingoUrl:'https://business.allingo.vn.invalid/track/ALG-FIXTURE-1'},'ru'),false);
assert.equal(document.querySelector('iframe').hidden,true);
assert.equal(toggle.hidden,true);
assert.equal(document.querySelector('.tracking').classList.contains('tracking--history'),false);
ui.window.close();

const publicJs=await readFile(new URL('../js/cafe/public-tracking.js',import.meta.url),'utf8');
for(const from of ['customer','staff']){
 const page=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,
  url:'https://umma.example/delivery-tracking.html?from='+from+'#grab='+'a'.repeat(64)});
 const w=page.window,d=w.document;
 w.ummaMenuI18n={t:(key,args)=>args?key.replace('{number}',args.number):key,locale:()=> 'ru'};
 w.fetch=async()=>Response.json({ok:true,number:840,stage:'assigned',timeline});
 w.eval(js);w.eval(publicJs);
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.equal(d.getElementById('back').href,from==='staff'?'https://umma.example/staff.html':'https://umma.example/menu/#orders=840');
 assert.equal(d.getElementById('grabAllingoMap').hidden,true);
 assert.equal(d.getElementById('grabCarrierLink').hidden,true);
 page.window.close();
}
assert.equal(grabDriverPhone('091 234 5678'),'+84912345678');
assert.equal(grabDriverPhone('tel:+84912345678'),'+84912345678');
assert.equal(grabDriverPhone('84912345678'),'+84912345678');
const inboxJs=await readFile(new URL('../js/cafe/order-inbox.js',import.meta.url),'utf8');
const inbox=new JSDOM('<!doctype html><html lang="ru"><body><ol id="feed"></ol></body></html>',{
 runScripts:'outside-only',url:'https://umma.example/menu/',
});
inbox.window.eval(js);
inbox.window.eval(await readFile(new URL('../js/cafe/connect-media.js',import.meta.url),'utf8'));
inbox.window.eval(inboxJs);
const {window}=inbox;
const inboxOrder={id,orderNumber:100,status:'ready',paymentStatus:'paid',orderType:'delivery',
 deliveryStatus:'picked_up',
 grabDelivery:{shareKey:row.shareKey,stage:'picked_up',timeline:timeline.slice(0,2).map(event=>({...event,images:[]}))}};
window.ummaOrderInbox.photoReceipt(()=>inboxOrder);
window.ummaOrderInbox.publish(inboxOrder);
const feed=window.document.getElementById('feed');
window.ummaOrderInbox.renderChatFeed(feed);
assert.equal(feed.querySelectorAll('.umma-chat-order-card').length,1);
assert.match(feed.textContent,/Курьер назначен/);
const pickupSelector='.umma-grab-pickup-message';
assert.equal(feed.querySelectorAll(pickupSelector).length,1);
assert.match(feed.querySelector(pickupSelector).textContent,/Заказ №100 · Курьер забрал заказ/);
assert.equal(feed.querySelector(pickupSelector+' img'),null);
const laterChat=window.document.createElement('li');
laterChat.dataset.createdAt='2026-12-15T07:20:00Z';
feed.append(laterChat);
inboxOrder.grabDelivery={...inboxOrder.grabDelivery,timeline:timeline.slice(0,2)};
window.ummaOrderInbox.publish(inboxOrder);
window.ummaOrderInbox.renderChatFeed(feed);
window.ummaOrderInbox.renderChatFeed(feed);
await new Promise(resolve=>setTimeout(resolve,0));
const pickup=feed.querySelector(pickupSelector);
assert.equal(feed.querySelectorAll(pickupSelector).length,1);
assert.equal(pickup.querySelector('img').src,timeline[1].images[0]);
assert.equal(pickup.nextElementSibling,laterChat);
assert.equal(feed.querySelectorAll('.grab-gallery img').length,0);
assert.equal(feed.querySelector('[data-courier-chat-order]'),null);
const contact=feed.querySelector('.umma-grab-contact button');
let resolveContact;
window.fetch=()=>new Promise(resolve=>{resolveContact=resolve;});
contact.click();
window.ummaOrderInbox.renderChatFeed(feed);
assert.equal(contact,feed.querySelector('.umma-grab-contact button'));
resolveContact(Response.json({ok:true,phone:'+84912345678'}));
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(feed.querySelector('a[href^="sms:"]').getAttribute('href'),'sms:+84912345678');
assert.equal(feed.querySelector('a[href^="tel:"]').getAttribute('href'),'tel:+84912345678');
const zalo=feed.querySelector('a[href="https://zalo.me/0912345678"]');
assert.ok(zalo);
assert.equal(zalo.target,'_blank');
assert.equal(zalo.rel,'noopener noreferrer');
assert.equal(feed.querySelector('a[href^="https://wa.me/"]'),null);
const internationalContact=window.ummaGrabTracking.contactButton(inboxOrder.grabDelivery,'en');
window.document.body.append(internationalContact);
window.fetch=async()=>Response.json({ok:true,phone:'+14155550123'});
internationalContact.querySelector('button').click();
await new Promise(resolve=>setTimeout(resolve,0));
assert.ok(internationalContact.querySelector('a[href="tel:+14155550123"]'));
assert.equal(internationalContact.querySelector('a[href*="zalo.me"]'),null);
internationalContact.remove();
const fallbackContact=window.ummaGrabTracking.contactButton({...inboxOrder.grabDelivery,trackingUrl:officialGrab},'en');
let cafeDraft;
window.ummaCustomerConnect={openDraft:text=>{cafeDraft=text;}};
window.document.body.append(fallbackContact);
window.fetch=async()=>Response.json({ok:true,phone:null});
fallbackContact.querySelector('button').click();
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(fallbackContact.querySelector('a').href,officialGrab);
assert.equal(fallbackContact.querySelector('a[href^="tel:"]'),null);
fallbackContact.querySelector('button:last-child').click();
assert.match(cafeDraft,/contact the Grab courier/);
fallbackContact.remove();

inboxOrder.status='completed';
const duplicateTimeline=timeline.map(event=>event.stage==='delivered'?{...event,images:[timeline[1].images[0]+'?signature=renewed',...event.images]}:event);
inboxOrder.grabDelivery={...inboxOrder.grabDelivery,stage:'delivered',timeline:duplicateTimeline};
inboxOrder.deliveryStatus='delivered';
window.ummaOrderInbox.publish(inboxOrder);
window.ummaOrderInbox.renderChatFeed(feed,'100');
assert.equal(feed.querySelectorAll('.grab-gallery img').length,0);
assert.equal(feed.querySelectorAll(pickupSelector).length,1);
assert.equal(feed.querySelectorAll(pickupSelector+' img').length,1);
assert.equal(feed.querySelector('.umma-grab-contact'),null);
assert.equal(feed.querySelectorAll('.umma-grab-delivered-message').length,1);
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(feed.querySelector('.umma-grab-delivered-message img').src,timeline[2].images[0]);
assert.equal(feed.querySelectorAll('.umma-grab-delivered-message img').length,1);
assert.equal(feed.querySelectorAll('.umma-grab-proof-grid img').length,2);
window.ummaOrderInbox.renderChatFeed(feed);
assert.equal(feed.querySelectorAll('.umma-grab-delivered-message').length,1);
inbox.window.close();
console.log('PASS Grab order card stages and photos, contact authorization, stable Zalo, SMS and call actions and removal after delivery.');
console.log('PASS direct official Grab tracking, canonical timeline stages, unique pickup and drop-off photos.');

