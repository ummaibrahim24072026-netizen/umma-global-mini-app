import {googleCashQuote,googleRubleQuote,googleTengeQuote} from './ruble-rate.ts';
import {assortmentClient} from '../_shared/cafe-assortment-auth.ts';
import {paymentFor} from '../cafe-my-orders/payment.ts';
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'content-type','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const reply=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers});
const cafeId='e22788bd-4734-4b3a-911e-ba103d52617a';
async function primaryPaymentQuote(method:string){
 if(method==='sber'){
  const quote=await googleRubleQuote();
  return quote&&{currency:'RUB',vndPerUnit:Number(quote.vndPerRub),quotedAt:quote.quotedAt,source:'Google Finance'};
 }
 if(method==='kaspi'){
  const quote=await googleTengeQuote();
  return quote&&{currency:'KZT',vndPerUnit:Number(quote.vndPerKzt),quotedAt:quote.quotedAt,source:'Google Finance'};
 }
 if(method==='usd'||method==='eur')return googleCashQuote(method==='usd'?'USD':'EUR');
 return null;
}
type GuestQuote={currency:string,vndPerUnit:number,quotedAt:string,source:string};
const guestFxCache=new Map<string,{quote:GuestQuote,until:number}>();
const guestFxRequests=new Map<string,Promise<GuestQuote|null>>();
let backupFx: {rates:Record<string,number>,quotedAt:string,until:number}|null=null;
let backupRequest:Promise<typeof backupFx>|null=null;
async function backupRates(){
 if(backupFx&&Date.now()<backupFx.until)return backupFx;
 if(backupRequest)return backupRequest;
 backupRequest=(async()=>{
  try{
   const res=await fetch('https://open.er-api.com/v6/latest/USD',{signal:AbortSignal.timeout(5000)});
   if(!res.ok)return null;
   const data=await res.json();
   const timestamp=Number(data.time_last_update_unix)*1000;
   if(data.result!=='success'||data.base_code!=='USD'||!Number.isFinite(timestamp)||timestamp>Date.now()+60000||Date.now()-timestamp>=72*3600000)return null;
   backupFx={rates:data.rates,quotedAt:new Date(timestamp).toISOString(),until:Date.now()+3600000};
   return backupFx;
  }catch{return null;}
 })().finally(()=>{backupRequest=null;});
 return backupRequest;
}
async function paymentQuote(method:string):Promise<GuestQuote|null>{
 if(!['sber','kaspi','usd','eur'].includes(method))return null;
 const cached=guestFxCache.get(method),age=method==='usd'||method==='eur'?86400000:72*3600000;
 if(cached&&Date.now()<cached.until)return cached.quote;
 const pending=guestFxRequests.get(method);if(pending)return pending;
 const task=(async()=>{
  // Start the independent backup at the same time, but prefer Google Finance.
  const backup=backupRates();
  const primary=await Promise.race([primaryPaymentQuote(method),new Promise<null>(resolve=>setTimeout(()=>resolve(null),8500))]);
  if(primary){guestFxCache.set(method,{quote:primary,until:Math.min(Date.now()+300000,Date.parse(primary.quotedAt)+age)});return primary;}
  const rates=await backup;
  const currency=method==='sber'?'RUB':method==='kaspi'?'KZT':method.toUpperCase();
  const bounds=currency==='RUB'?[10,10000]:currency==='KZT'?[1,1000]:[1000,100000];
  const rate=rates?Number(rates.rates.VND)/Number(rates.rates[currency]):NaN;
  if(rates&&Date.now()-Date.parse(rates.quotedAt)<age&&Number.isFinite(rate)&&rate>=bounds[0]&&rate<=bounds[1]){
   const quote={currency,vndPerUnit:Number(rate.toFixed(8)),quotedAt:rates.quotedAt,source:'ExchangeRate-API'};
   guestFxCache.set(method,{quote,until:Math.min(Date.now()+300000,Date.parse(quote.quotedAt)+age)});return quote;
  }
  return cached&&Date.now()-Date.parse(cached.quote.quotedAt)<age?cached.quote:null;
 })().finally(()=>guestFxRequests.delete(method));
 guestFxRequests.set(method,task);return task;
}
async function guestPayment(db: ReturnType<typeof createClient>, order: any) {
 if(!['bank_transfer','cash'].includes(order.payment_method))return paymentFor(order);
 if(order.payment_status!=='pending'||['cancelled','completed'].includes(order.status))return null;
 const {data,error}=await db.rpc('cafe_guest_checkout_payment',{p_order_id:order.id});
 if(error)throw error;
 return data?.currency?data:null;
}
async function receiptFor(db: ReturnType<typeof createClient>, orderId: string) {
 const {data,error}=await db.from('cafe_orders')
  .select('subtotal_vnd,delivery_fee_vnd,discount_vnd,total_vnd,payment_method,payment_status,status,order_type,delivery_status,dispatch_mode,requires_prepayment,customer_telegram_id,courier_telegram_id,green_sm_stage,green_sm_tracking_url,grab_delivery,cafe_order_items(product_name_ru,product_name_en,product_name_vi,quantity,unit_price_vnd,line_total_vnd,combo_components),cafe_payment_receipts(tendered_amount_vnd,change_given_vnd)')
  .eq('id',orderId)
  .eq('cafe_payment_receipts.payment_method','cash')
  .eq('cafe_payment_receipts.receipt_status','confirmed')
  .order('collected_at',{referencedTable:'cafe_payment_receipts',ascending:false})
  .limit(1,{referencedTable:'cafe_payment_receipts'})
  .maybeSingle();
 if(error||!data){
  console.error('Guest receipt unavailable',error?.code);
  return {};
 }
 const cash=data.cafe_payment_receipts[0];
 const isGreenSm=!data.grab_delivery&&data.order_type==='delivery'&&data.dispatch_mode==='manual'&&data.requires_prepayment&&data.customer_telegram_id==null&&data.courier_telegram_id==null;
 // The customer receipt exposes only the provider classification, never the staff/customer IDs.
 // The client must not open UMMA courier chat for Grab/Green or an unknown manual delivery.
 const inhouse=data.order_type==='delivery'&&!data.grab_delivery&&!isGreenSm&&!data.green_sm_stage&&!data.green_sm_tracking_url&&
  (['nearest','broadcast'].includes(data.dispatch_mode)||data.courier_telegram_id!=null);
 return {
  totalVnd:data.total_vnd,orderType:data.order_type,paymentMethod:data.payment_method,paymentStatus:data.payment_status,status:data.status,
  items:data.cafe_order_items.map(({product_name_ru,product_name_en,product_name_vi,quantity,unit_price_vnd,line_total_vnd,combo_components})=>({
   name_ru:product_name_ru,name_en:product_name_en,name_vi:product_name_vi,quantity,unitPriceVnd:unit_price_vnd,lineTotalVnd:line_total_vnd,comboComponents:combo_components,
  })),
  isGreenSm,dispatchMode:inhouse?'inhouse':null,
  grabDelivery:data.grab_delivery,
  ...(data.grab_delivery?{deliveryStatus:data.delivery_status}:{}),
  greenSmStage:data.grab_delivery?null:data.green_sm_stage,greenSmTrackingUrl:data.green_sm_tracking_url,
  subtotalVnd:data.subtotal_vnd,deliveryFeeVnd:data.delivery_fee_vnd,discountVnd:data.discount_vnd,
  cashReceipt:data.payment_method==='cash'&&data.payment_status==='paid'&&cash?.tendered_amount_vnd!=null&&cash.change_given_vnd!=null
   ?{tenderedVnd:cash.tendered_amount_vnd,changeVnd:cash.change_given_vnd}:null,
 };
}
Deno.serve(async req=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers});
 if(req.method!=='GET'&&req.method!=='POST')return reply({ok:false,error:'Method not allowed'},405);
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 if(req.method==='GET'){
  const params=new URL(req.url).searchParams;
  if(params.has('paymentOptions')){
   const [rates,cod]=await Promise.all([
    db.rpc('cafe_guest_payment_rates',{p_location_id:cafeId}),
    db.rpc('cafe_grab_cod_available',{p_location:cafeId}),
   ]);
   return rates.error||!rates.data?reply({ok:false},503):reply({ok:true,...rates.data,grabCod:cod.data===true});
  }
  const method=params.get('paymentQuote');
  if(method){
   if(!['sber','kaspi','usd','eur'].includes(method))return reply({ok:false},400);
   const quote=await paymentQuote(method);
   return quote?reply({ok:true,...quote}):reply({ok:false,code:'PAYMENT_RATE_UNAVAILABLE'},503);
  }
  if(params.has('rubRate')){
   const quote=await googleRubleQuote();
   return quote?reply({ok:true,...quote}):reply({ok:false,code:'RUBLE_RATE_UNAVAILABLE'},503);
  }
  if(!new URL(req.url).searchParams.has('catalog')){const target=new URL('https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/menu/');const point=new URL(req.url).searchParams.get('point');if(point)target.searchParams.set('point',point.slice(0,80));return Response.redirect(target.href,302);}
  const {data,error}=await db.rpc('cafe_ready_catalog',{p_location:new URL(req.url).searchParams.get('location')||'e22788bd-4734-4b3a-911e-ba103d52617a'});
  return error?reply({ok:false,error:'Menu unavailable'},503):reply(data);
 }
 try{
  const raw=await req.text();if(raw.length>12000)return reply({ok:false,error:'Request too large'},413);
  const b=JSON.parse(raw);
  if(b.action==='status'){
   if(!/^[0-9a-f-]{36}$/i.test(b.requestKey||'')||!/^[0-9a-f-]{36}$/i.test(b.orderId||''))return reply({ok:false,error:'Invalid request'},400);
   const {data,error}=await db.rpc('cafe_guest_order_status',{p_request_key:b.requestKey,p_order_id:b.orderId});
   if(error||!data?.order)return reply({ok:false,error:'Order unavailable'},404);
   const o=data.order;
   const order={id:o.id,orderNumber:o.orderNumber,totalVnd:o.totalVnd,paymentMethod:o.payment_method,paymentStatus:o.payment_status,status:o.status,stockReservedUntil:o.stockReservedUntil,preorderWaiting:o.preorderWaiting,preorderExpectedAt:o.preorderExpectedAt,...await receiptFor(db,o.id)};
   return reply({ok:true,order,payment:await guestPayment(db,{...o,order_number:o.orderNumber,total_vnd:order.totalVnd,payment_method:order.paymentMethod,payment_status:order.paymentStatus,status:order.status})});
  }
  if(b.action==='specialCheckout'){
   if(b.locationId!==cafeId||!(/^[0-9a-f-]{36}$/i).test(b.specialRequestId||''))return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},400);
   let client;
   try{client=await assortmentClient(b);}catch{return reply({ok:false,code:'ASSORTMENT_ACCESS'},403);}
   // Stable on retry, scoped to this customer and request, and separate from the public request id.
   const trackingToken=Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',
    await crypto.subtle.importKey('raw',new TextEncoder().encode(Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!),{name:'HMAC',hash:'SHA-256'},false,['sign']),
    new TextEncoder().encode('special-delivery:'+client.key+':'+b.specialRequestId)
   )),v=>v.toString(16).padStart(2,'0')).join('');
   const trackingHash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(trackingToken))),v=>v.toString(16).padStart(2,'0')).join('');
   const {data,error}=await db.rpc('cafe_assortment_checkout',{p_client:client.key,p_location:cafeId,
    p_request:b.specialRequestId,p_ip_hash:trackingHash,
    p_data:{name:b.name,phone:b.phone,address:b.address,latitude:b.latitude,longitude:b.longitude,trackingHash,greenQuoteKey:b.greenQuoteKey}});
   if(error)return reply({ok:false,code:/^(?:ASSORTMENT|GREEN)_[A-Z_]+$/.test(error.message)?error.message:'ASSORTMENT_INVALID_REQUEST'},409);
   const {data:o,error:orderError}=await db.from('cafe_orders').select('*').eq('id',data.orderId).single();
   if(orderError)return reply({ok:false,code:'ASSORTMENT_ERROR'},503);
   return reply({ok:true,requestKey:data.requestKey,trackingToken:o.order_type==='delivery'?trackingToken:null,
    order:{id:o.id,orderNumber:o.order_number,preorderWaiting:o.preorder_waiting,preorderExpectedAt:o.preorder_expected_at,
      scheduledAt:o.special_request_scheduled_at,...await receiptFor(db,o.id)},payment:paymentFor(o)});
  }
  if(b.orderType!=null&&!['pickup','dine_in','delivery'].includes(b.orderType))return reply({ok:false,error:'Invalid order type'},400);
  const delivery=b.orderType==='delivery';
  if(delivery&&(typeof b.address!=='string'||b.address.trim().length<8||b.address.length>250||typeof b.latitude!=='number'||typeof b.longitude!=='number'||!Number.isFinite(b.latitude)||!Number.isFinite(b.longitude)))return reply({ok:false,error:'Invalid delivery point'},400);
  if(b.paymentMethod!=null&&!['cash','qr','bank_transfer','usd','eur','sber','kaspi','usdt'].includes(b.paymentMethod))return reply({ok:false,error:'Invalid payment method'},400);
  if(delivery&&!['cash','qr','sber','kaspi','bank_transfer'].includes(b.paymentMethod||'qr')){
   return reply({ok:false,code:'PAYMENT_METHOD_UNAVAILABLE'},422);
  }
  const requestedCash=b.requestedCashVnd;
  if(requestedCash!=null&&(!delivery||b.paymentMethod!=='cash'||!Number.isInteger(requestedCash)||requestedCash<=0||requestedCash>2147483647))
   return reply({ok:false,error:'Invalid requested cash'},400);
  if(b.tableNumber!=null&&(typeof b.tableNumber!=='string'||(b.tableNumber!==''&&!/^[1-6]$/.test(b.tableNumber))))return reply({ok:false,error:'Invalid table'},400);
  if(b.action!=='create'||typeof b.requestKey!=='string'||!/^[0-9a-f-]{36}$/i.test(b.requestKey))return reply({ok:false,error:'Invalid request'},400);
  if(b.locationId!==cafeId)return reply({ok:false,error:'Invalid cafe'},400);
  const ip=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown').trim();
  const salt=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');if(!salt)return reply({ok:false,error:'Service unavailable'},503);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(salt+':'+ip));
  const ipHash=Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
  const trackingToken=delivery?Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',await crypto.subtle.importKey('raw',new TextEncoder().encode(salt),{name:'HMAC',hash:'SHA-256'},false,['sign']),new TextEncoder().encode('guest-delivery:'+b.requestKey))),v=>v.toString(16).padStart(2,'0')).join(''):null;
  const trackingHash=trackingToken?Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(trackingToken))),v=>v.toString(16).padStart(2,'0')).join(''):null;
  const orderArgs={...(delivery?{p_address:b.address,p_lat:b.latitude,p_lng:b.longitude,p_token_hash:trackingHash}:{}),p_request_key:b.requestKey,p_ip_hash:ipHash,p_location_id:b.locationId,p_items:b.items,p_customer_name:typeof b.name==='string'?b.name:'',p_customer_phone:typeof b.phone==='string'?b.phone:'',p_table_number:b.orderType==='dine_in'&&!b.tableNumber?'dine_in':typeof b.tableNumber==='string'?b.tableNumber:null,p_source:typeof b.point==='string'?b.point.slice(0,80):''};
  const args={...orderArgs,p_payment_method:b.paymentMethod||(delivery?'qr':'cash')};
  const quote=b.paymentMethod==='bank_transfer'?await paymentQuote('sber'):null;
  const extended=['usd','eur','sber','kaspi','usdt'].includes(b.paymentMethod);
  const fx=extended?await paymentQuote(b.paymentMethod):null;
  const {data,error}=requestedCash!=null
   ?await db.rpc('submit_cafe_guest_delivery_cash',{...orderArgs,p_requested_cash_vnd:requestedCash})
   :extended
   ?await db.rpc('submit_cafe_guest_payment_choice',{p_args:args,p_method:b.paymentMethod,p_rate:fx?.vndPerUnit??null,p_quoted_at:fx?.quotedAt??null})
   :b.paymentMethod==='bank_transfer'
   ?await db.rpc('submit_cafe_web_ruble_order',{p_args:args,p_vnd_per_rub:quote?.vndPerUnit??null,p_quoted_at:quote?.quotedAt??null})
   :await db.rpc(delivery?'submit_cafe_guest_delivery_v4':'submit_cafe_guest_order_v3',args);
  if(error){if(['COMBO_PRICE_CHANGED','INVALID_COMBO_SELECTION','GREEN_QUOTE_REQUIRED'].includes(error.message))return reply({ok:false,code:error.message},409);if(['CASH_AMOUNT_TOO_LOW','PAYMENT_METHOD_UNAVAILABLE','PAYMENT_RATE_UNAVAILABLE','GRAB_COD_UNAVAILABLE'].includes(error.message))return reply({ok:false,code:error.message},422);if(error.message?.includes('RUBLE_RATE_UNAVAILABLE'))return reply({ok:false,code:'RUBLE_RATE_UNAVAILABLE'},422);if(error.message?.includes('READY_STOCK_UNAVAILABLE'))return reply({ok:false,code:'STOCK_UNAVAILABLE',error:'Часть блюд уже закончилась. Обновите корзину.'},409);console.error('Guest checkout rejected',error.code,error.message);return reply({ok:false,error:'Не удалось оформить заказ. Проверьте данные или позвоните в кафе.'},400);}
  if(delivery&&data?.order){data.trackingToken=trackingToken;data.order.orderType='delivery';}
  if(data?.order){
   const o=data.order;
   if(b.guestToken||b.initData){
    try{
     const client=await assortmentClient(b);
     const conversion=await db.rpc('cafe_assortment_guest_conversion',{p_client:client.key,p_key:b.requestKey,p_order:o.id});
     if(conversion.error)console.error('Cafe assortment attribution',conversion.error.code);
    }catch{/* attribution does not affect checkout */}
   }
   Object.assign(o,await receiptFor(db,o.id));
   data.payment=await guestPayment(db,{id:o.id,order_number:o.orderNumber,total_vnd:o.totalVnd,location_id:b.locationId,payment_method:o.paymentMethod,payment_status:o.paymentStatus,status:o.status,currency:'VND'});
  }
  return reply(data,201);
 }catch(e){console.error('Guest checkout error',e);return reply({ok:false,error:'Сервис временно недоступен'},500)}
});
