import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {allingo, AllingoError, grabOptions, grabProgress, grabQuote} from '../_shared/allingo.ts';

const orderIdPattern=/^ord_[0-9a-f-]{36}$/i;
type DB=ReturnType<typeof createClient>;
type Job={
  orderId:string;
  maxPrice:number;
  providerId:string|null;
  firstAttempt:string|null;
  payload:{pickup:unknown;dropoff:unknown;package:unknown;service_id?:string;estimated_price?:number};
};

async function runJob(db:DB, job:Job, lease:string) {
  let providerId=job.providerId;
  let attempted=Boolean(job.firstAttempt);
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
      const quote=job.payload.service_id&&job.payload.estimated_price
        ? {serviceId:job.payload.service_id,price:job.payload.estimated_price}
        : await grabQuote({pickup,dropoff,package:parcel});
      if(!quote||quote.price>job.maxPrice) {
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
        deliverable_payment_method:'prepaid',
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
    if(rank>=0 && rank<ranks.indexOf(old?.stage)) progress.stage=old.stage;
    progress.trackingUrl ||= old?.trackingUrl || null;
    progress.trackingId ||= old?.trackingId || null;
    const finishedReturn=['returned','return_finished'].includes(result?.status)||['returned','return_finished'].includes(result?.delivery?.status);
    const manual=progress.stage==='cancelled';
    const terminal=['delivered','cancelled','failed'].includes(progress.stage)||finishedReturn;
    const positionAt=progress.latitude===null?null:
      old?.latitude===progress.latitude&&old?.longitude===progress.longitude&&old?.positionAt
        ?old.positionAt:new Date().toISOString();
    await save({...progress,positionAt,canUseManual:manual},terminal,manual);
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

const trackingHeaders={
  'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS',
  'Access-Control-Allow-Headers':'content-type','Cache-Control':'no-store',
};

Deno.serve(async req=>{
  if(req.method==='OPTIONS') return new Response(null,{status:204,headers:trackingHeaders});
  if(req.method==='POST'&&new URL(req.url).searchParams.has('tracking')){
    try{
      const raw=await req.text();
      if(raw.length>256) return new Response(null,{status:400,headers:trackingHeaders});
      const {key}=JSON.parse(raw);
      if(typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key)) return new Response(null,{status:404,headers:trackingHeaders});
      const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
      const {data,error}=await db.rpc('cafe_grab_tracking',{p_key:key});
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
      const {pickup,dropoff,package:parcel}=body;
      const quote=await grabQuote({pickup,dropoff,package:parcel});
      return Response.json({ok:true,available:quote!==null,priceVnd:quote?.price??null});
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
