import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {sha256,verifyWebStaffSession} from '../_shared/web-staff-auth.ts';
import {grabQuote} from '../_shared/allingo.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'content-type','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const uuid=(x:unknown)=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({ok:false},405);
 try{
  const raw=await req.text();if(raw.length>4096)return reply({ok:false},413);
  const b=JSON.parse(raw);
  if(!b||typeof b!=='object')return reply({ok:false},400);
  const salt=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),url=Deno.env.get('SUPABASE_URL');
  if(!salt||!url)return reply({ok:false},503);
  const db=createClient(url,salt,{auth:{persistSession:false,autoRefreshToken:false}});
  let result;
  if(b.action==='request'){
   if(!uuid(b.requestKey)||!uuid(b.locationId)||typeof b.address!=='string'||b.address.trim().length<8||b.address.length>250||!Number.isFinite(b.latitude)||!Number.isFinite(b.longitude))return reply({ok:false,code:'GREEN_INVALID_DESTINATION'},400);
   const ip=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'unknown').trim();
   result=await db.rpc('cafe_green_quote_request',{p_key:b.requestKey,p_location:b.locationId,p_address:b.address,p_lat:b.latitude,p_lng:b.longitude,p_ip_hash:await sha256(salt+':'+ip)});
   if(!result.error&&result.data?.quoteStatus==='pending'){
    try{
     const {data:context}=await db.rpc('cafe_grab_quote_context',{p_key:b.requestKey});
     if(context){
      const quote=await grabQuote(context);
      if(quote){
       const confirmed=await db.rpc('cafe_grab_confirm_quote',{p_key:b.requestKey,p_cost:quote.price,p_service:quote.serviceId,p_package:context.package});
       if(!confirmed.error)result=confirmed;
      }
     }
    }catch{ /* Keep the existing manual quote path when the carrier is unavailable. */ }
   }
  }else if(b.action==='status'){
   if(!uuid(b.requestKey))return reply({ok:false},400);
   result=await db.rpc('cafe_green_quote_status',{p_key:b.requestKey});
  }else if(b.action==='staffList'||b.action==='staffConfirm'){
   if(typeof b.initData!=='string')return reply({ok:false},403);
   let actor:number;
   try{actor=await verifyWebStaffSession(db,b.initData);}catch{return reply({ok:false,code:'STAFF_ACCESS'},403);}
   if(!Number.isSafeInteger(actor))return reply({ok:false},403);
   if(b.action==='staffList')result=await db.rpc('cafe_green_quote_list',{p_actor:actor});
   else{
    if(!uuid(b.requestKey)||!Number.isInteger(b.greenCostVnd)||b.greenCostVnd<1||b.greenCostVnd>1000000)return reply({ok:false,code:'GREEN_INVALID_COST'},400);
    result=await db.rpc('cafe_green_quote_confirm',{p_actor:actor,p_key:b.requestKey,p_green_cost:b.greenCostVnd});
   }
  }else return reply({ok:false},400);
  if(result.error){const code=/^GREEN_[A-Z_]+$/.test(result.error.message)?result.error.message:'GREEN_SERVICE_UNAVAILABLE';return reply({ok:false,code},code==='GREEN_QUOTE_ACCESS'?403:code==='GREEN_QUOTE_RATE_LIMIT'?429:409);}
  return reply(result.data);
 }catch{return reply({ok:false,code:'GREEN_SERVICE_UNAVAILABLE'},503);}
});
