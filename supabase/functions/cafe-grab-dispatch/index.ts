import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {allingo, AllingoError, grabOptions, grabDriverPhone, grabProgress, grabQuote, grabTimeline, grabPhotoIdentity} from '../_shared/allingo.ts';

const orderIdPattern=/^ord_[0-9a-f-]{36}$/i;
type DB=ReturnType<typeof createClient>;
type Job={
  orderId:string;
  maxPrice:number;
  providerId:string|null;
  firstAttempt:string|null;
  payload:{pickup:unknown;dropoff:unknown;package:unknown;service_id?:string;estimated_price?:number;cod_amount?:number};
};

async function runJob(db:DB, job:Job, lease:string) {
  let providerId=job.providerId;
  let attempted=Boolean(job.firstAttempt);
  const codAmount=job.payload.cod_amount||0;
  const save=async (view:Record<string,unknown>|null,terminal=false,manual=false,delay=60)=>{
    const {error}=await db.rpc('cafe_grab_finish',{
      p_order:job.orderId,p_lease:lease,p_provider:providerId,p_view:view,
      p_terminal:terminal,p_manual:manual,p_delay:delay,
    });
    if(error) throw new Error('grab_save_failed');
  };
  try {
    if (!providerId && job.firstAttempt && Date.now()-Date.parse(job.firstAttempt)>10*60*1000) {
      return await save({stage:'review',canUseManual:false,reason:'booking_unconfirmed'},true);
    }
    let result;
    if(providerId) {
      result=await allingo('/orders/'+encodeURIComponent(providerId));
    } else {
      const {pickup,dropoff,package:parcel}=job.payload;
      const savedQuote=job.payload.service_id&&job.payload.estimated_price
        ? {serviceId:job.payload.service_id,price:job.payload.estimated_price}:null;
      const quote=codAmount>0&&!attempted
        ? await grabQuote({pickup,dropoff,package:parcel},codAmount)
        : savedQuote||await grabQuote({pickup,dropoff,package:parcel});
      const changedCodQuote=codAmount>0&&savedQuote&&quote&&
        (quote.serviceId!==savedQuote.serviceId||quote.price!==savedQuote.price);
      if(!quote||quote.price>job.maxPrice||changedCodQuote) {
        return await save({stage:'failed',canUseManual:true,reason:quote?'price_changed':'grab_unavailable'},true,true);
      }
      const prepared=await db.rpc('cafe_grab_prepare',{
        p_order:job.orderId,p_lease:lease,p_service:quote.serviceId,p_price:quote.price,
      });
      if(prepared.error) throw new Error('grab_prepare_failed');
      if(prepared.data!==true) {
        return await save({stage:attempted?'review':'failed',canUseManual:!attempted,reason:'booking_paused'},true,!attempted);
      }
      attempted=true;
      result=await allingo('/orders',{
        ...job.payload,...grabOptions,service_id:quote.serviceId,estimated_price:quote.price,
        cod_amount:codAmount,deliverable_payment_method:codAmount>0?'cod':'prepaid',
      },'umma-grab-'+job.orderId);
      if(!orderIdPattern.test(result?.id||'')||result.test_mode===true||result.livemode===false) {
        throw new Error('grab_invalid_booking_response');
      }
      providerId=result.id;
    }
    const progress=grabProgress(result);
    // An older carrier snapshot must not move the live delivery backwards.
    const previous=await db.from('cafe_orders').select('grab_delivery').eq('id',job.orderId).single();
    if(previous.error) throw new Error('grab_previous_state_failed');
    const ranks=['booking','booked','assigned','arrived','picked_up'];
    const old=previous.data.grab_delivery;
    const rank=ranks.indexOf(progress.stage);
    if(old?.stage==='delivered'){progress.stage='delivered';progress.latitude=null;progress.longitude=null;}
    else if(rank>=0 && rank<ranks.indexOf(old?.stage)) progress.stage=old.stage;
    progress.trackingUrl ||= grabProgress({delivery:{partner_track_link:old?.trackingUrl}}).trackingUrl;
    progress.allingoUrl ||= old?.allingoUrl || null;
    progress.trackingId ||= old?.trackingId || null;
    const manual=progress.stage==='cancelled';
    let timeline=old?.timeline||[];
    // Photos can reach the timeline shortly after the courier confirms handover.
    const proofUntil=progress.stage==='delivered'
      ?old?.proofUntil||new Date(Date.now()+24*60*60*1000).toISOString():null;
    try{
      timeline=grabTimeline(await allingo('/orders/'+encodeURIComponent(providerId)+'/timeline'),timeline);
    }catch{ /* A timeline outage must not block a verified delivery status. */ }
    const pickupPhotos=new Set(timeline.filter(event=>['picked_up','to_destination'].includes(event.stage))
      .flatMap(event=>event.images||[]).map(grabPhotoIdentity).filter(Boolean));
    const hasPickupPhoto=pickupPhotos.size>0;
    const hasDeliveryPhoto=timeline.some(event=>event.stage==='delivered'&&(event.images||[]).some(url=>{
      const key=grabPhotoIdentity(url);
      return key!==null&&!pickupPhotos.has(key);
    }));
    const checkingPhotos=proofUntil!==null&&Date.parse(proofUntil)>Date.now()&&!(hasPickupPhoto&&hasDeliveryPhoto);
    const terminal=(progress.stage==='delivered'&&!checkingPhotos)||['cancelled','failed','returned'].includes(progress.stage);
    const positionAt=progress.latitude===null?null:
      old?.latitude===progress.latitude&&old?.longitude===progress.longitude&&old?.positionAt
        ?old.positionAt:new Date().toISOString();
    await save({...progress,positionAt,timeline,proofUntil,checkingPhotos,canUseManual:manual},terminal,manual,progress.stage==='delivered'&&checkingPhotos?120:25);
  } catch(error) {
    const code=error instanceof AllingoError?error.code:'provider_unavailable';
    // Once a POST may have succeeded, retry only its exact body with the same key.
    // A definitive rejection is safe to release for a manual booking on the first attempt.
    const definitive=!job.firstAttempt && !providerId && error instanceof AllingoError &&
      [400,402,403,422].includes(error.status) && (attempted || error.status===403);
    if(definitive) return await save({stage:'failed',canUseManual:true,reason:code},true,true);
    if(!attempted && error instanceof AllingoError && error.status<500 && error.status!==429) {
      return await save({stage:'failed',canUseManual:true,reason:code},true,true);
    }
    if(!attempted) return await save({stage:'booking',canUseManual:false,reason:code},false,false,90);
    await save(null,false,false,90);
  }
}

// Cache the carrier lookup briefly, after the order capability is verified in SQL.
const driverRequests=new Map<string,{expires:number,result:Promise<string|null>}>();
function driverPhone(providerId:string){
  const previous=driverRequests.get(providerId);
  const now=Date.now();
  if(previous&&previous.expires>now)return previous.result;
  for(const [key,entry] of driverRequests)if(entry.expires<=now)driverRequests.delete(key);
  if(driverRequests.size>=100)throw new Error('grab_driver_lookup_busy');
  const orderPath='/orders/'+encodeURIComponent(providerId);
  const result=(async()=>{
    // The order and driver endpoints are two authorized sources for the same delivery.
    // Race only read-only requests, return the first valid driver number, and never
    // inspect recipient/sender phone fields. A missing/unsupported endpoint must not
    // prevent the other one from succeeding.
    let noPhone=false;
    const extract=(driver:any)=>grabDriverPhone(driver?.phone)||grabDriverPhone(driver?.phone_number)||grabDriverPhone(driver?.mobile_number);
    const readPhone=async(path:string,fromDriverEndpoint:boolean)=>{
      try{
        const response=await allingo(path);
        const driver=fromDriverEndpoint
          ?response?.driver??response?.data?.driver??response
          :response?.delivery?.driver??response?.driver??response?.data?.delivery?.driver??response?.data?.driver;
        const phone=extract(driver);
        if(phone)return phone;
        noPhone=true;throw new Error('driver_phone_missing');
      }catch(error){
        if(error instanceof AllingoError&&error.status===404)noPhone=true;
        throw error;
      }
    };
    try{return await Promise.any([readPhone(orderPath+'/driver',true),readPhone(orderPath,false)]);}
    catch(error){if(noPhone)return null;throw error;}
  })().catch(error=>{
    if(driverRequests.get(providerId)?.result===result)driverRequests.delete(providerId);
    if(error instanceof AllingoError&&error.status===404)return null;
    throw error;
  });
  driverRequests.set(providerId,{expires:now+20000,result});
  return result;
}

const trackingHeaders={
  'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS',
  'Access-Control-Allow-Headers':'content-type','Cache-Control':'no-store',
};

Deno.serve(async req=>{
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers:trackingHeaders});
  const params=new URL(req.url).searchParams;
  if(req.method==='POST'&&params.has('contact')){
    try{
      const raw=await req.text();
      if(raw.length>256)return Response.json({ok:false},{status:400,headers:trackingHeaders});
      const {key}=JSON.parse(raw);
      if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return Response.json({ok:false},{status:404,headers:trackingHeaders});
      const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      const {data,error}=await db.rpc('cafe_grab_contact',{p_key:key});
      if(error)return Response.json({ok:false},{status:503,headers:trackingHeaders});
      if(!orderIdPattern.test(data||''))return Response.json({ok:false},{status:404,headers:trackingHeaders});
      const phone=await driverPhone(data);
      // Assignment, payment or delivery can change during the provider request.
      const current=await db.rpc('cafe_grab_contact',{p_key:key});
      if(current.error)return Response.json({ok:false},{status:503,headers:trackingHeaders});
      if(current.data!==data)return Response.json({ok:false},{status:404,headers:trackingHeaders});
      return Response.json({ok:true,phone},{headers:trackingHeaders});
    }catch{
      return Response.json({ok:false},{status:503,headers:trackingHeaders});
    }
  }
  if(req.method==='POST'&&params.has('tracking')){
    try{
      const raw=await req.text();
      if(raw.length>256) return new Response(null,{status:400,headers:trackingHeaders});
      const {key}=JSON.parse(raw);
      if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)) return new Response(null,{status:404,headers:trackingHeaders});
      const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      const {data,error}=await db.rpc('cafe_grab_tracking',{p_key:key});
      // The authorized order key is already verified by the RPC. Return only the
      // confirmed destination pin (never the address or contact information).
      if(!error&&data?.ok&&!['delivered','cancelled','returned','failed'].includes(data.stage)){
        const row=await db.from('cafe_orders').select('delivery_address')
          .eq('order_number',data.number).eq('grab_delivery->>shareKey',key).maybeSingle();
        const match=typeof row.data?.delivery_address==='string'&&row.data.delivery_address
          .match(/Точка доставки:[ 	]*(-?\d+\.\d+),[ 	]*(-?\d+\.\d+)[ 	]*$/);
        if(match){
          const latitude=Number(match[1]),longitude=Number(match[2]);
          if(Number.isFinite(latitude)&&Number.isFinite(longitude)&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180)
            data.destination={latitude,longitude};
        }
      }
      return Response.json(data??{ok:false,code:'TRACKING_UNAVAILABLE'},{status:error?503:data?200:404,headers:trackingHeaders});
    }catch{
      return Response.json({ok:false,code:'TRACKING_UNAVAILABLE'},{status:400,headers:trackingHeaders});
    }
  }
  const bearer=req.headers.get('Authorization')||'';
  if(req.method!=='POST'||!/^Bearer [0-9]{10,12}\.[a-f0-9-]{36}\.[a-f0-9]{64}$/.test(bearer)) {
    return new Response('Unauthorized',{status:401});
  }
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  try {
    const authorization=await db.rpc('authorize_cafe_courier_worker_token',{p_token:bearer.slice(7)});
    if(authorization.error) return new Response('Authorization unavailable',{status:503});
    if(authorization.data?.authorized!==true) return new Response('Unauthorized',{status:401});
    const body=await req.json();
    if(body.action==='checkTariff'){
      const {pickup,dropoff,package:parcel,codAmount=0}=body;
      if(!Number.isSafeInteger(codAmount)||codAmount<0||codAmount>2147483647)return Response.json({ok:false},{status:400});
      const quote=await grabQuote({pickup,dropoff,package:parcel},codAmount);
      return Response.json({ok:true,available:quote!==null,priceVnd:quote?.price??null});
    }
    if(body.action==='checkWallet'){
      const wallet=await allingo('/wallet');
      const creditVnd=wallet?.currency==='VND'&&Number.isSafeInteger(wallet.delivery_credit)?wallet.delivery_credit:null;
      return Response.json({ok:creditVnd!==null,creditVnd});
    }
    if(body.action==='checkTimeline'){
      if(typeof body.trackId!=='string'||!/^ALG-[A-Z0-9-]{4,40}$/i.test(body.trackId)||
        typeof body.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(body.date)||!Number.isFinite(Date.parse(body.date))){
        return Response.json({ok:false},{status:400});
      }
      const from=new Date(body.date+'T00:00:00+07:00');
      const to=new Date(+from+86400000);
      const query=new URLSearchParams({limit:'50',created_after:from.toISOString(),created_before:to.toISOString()});
      const listed=await allingo('/orders?'+query);
      const order=Array.isArray(listed?.data)?listed.data.find((entry:any)=>entry.track_id===body.trackId):null;
      if(!orderIdPattern.test(order?.id||''))return Response.json({ok:true,found:false});
      const timeline=grabTimeline(await allingo('/orders/'+encodeURIComponent(order.id)+'/timeline'));
      return Response.json({ok:true,found:true,hasAllingoMap:Boolean(grabProgress(order).allingoUrl),
        stages:timeline.map(event=>({stage:event.stage,photos:event.images.length}))});
    }
    const started=Date.now();
    let processed=0;
    while(processed<5&&Date.now()-started<18000) {
      const lease=crypto.randomUUID();
      const claimed=await db.rpc('cafe_grab_claim',{p_lease:lease});
      if(claimed.error) throw new Error('grab_claim_failed');
      if(!claimed.data) break;
      await runJob(db,claimed.data,lease);
      processed++;
    }
    return Response.json({ok:true,processed});
  } catch {
    return Response.json({ok:false,error:'Grab dispatch unavailable'},{status:503});
  }
});

