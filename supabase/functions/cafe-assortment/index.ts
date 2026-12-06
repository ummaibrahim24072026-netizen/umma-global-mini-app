import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.99.1';
import {assortmentClient} from '../_shared/cafe-assortment-auth.ts';
import {sha256,verifyWebStaffSession} from '../_shared/web-staff-auth.ts';
import {verifyTelegramInitData} from '../delivery-chat/auth.ts';

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const headers={
 'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS',
 'Access-Control-Allow-Headers':'content-type,authorization,apikey,x-client-info',
 'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const claimToken=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const customerActions=new Set(['customerList','readUpdates','wait','unwait','request','cancelRequest','acceptOffer','claim']);
const staffActions=new Set(['staffList','activeWaits','setSale','configure','rejectRequest','proposeRequest','confirmRequest','counterIntake']);
const paths={
 ASSORTMENT_ACCESS:403, ASSORTMENT_CONFLICT:409, ASSORTMENT_INVALID_REQUEST:422,
 ASSORTMENT_RATE:429, ASSORTMENT_UNAVAILABLE:409, ASSORTMENT_UNPRICED:409,
};
Deno.serve(async request=>{
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(request.method!=='POST')return reply({ok:false},405);
 let body;
 try{
  const raw=await request.text();
  if(raw.length>17000)return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},413);
  body=JSON.parse(raw);
 }catch{return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},400);}
 const {action,locationId,details={}}=body??{};
 if(typeof locationId!=='string'||!uuid.test(locationId)||
   !customerActions.has(action)&&!staffActions.has(action)||
   !details||typeof details!=='object'||Array.isArray(details))
  return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},400);
 const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
 try{
  let result;
  if(staffActions.has(action)){
   let actor;
   try{
    const credential=typeof body.initData==='string'?body.initData:'';
    if(credential.length>10000)throw Error();
    actor=credential.startsWith('web:')?await verifyWebStaffSession(db,credential):
      await verifyTelegramInitData(credential,Deno.env.get('TELEGRAM_BOT_TOKEN')!);
   }catch{return reply({ok:false,code:'ASSORTMENT_ACCESS'},403);}
   if(action==='counterIntake'){
    if(!claimToken(body.claimToken))return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},400);
    result=await db.rpc('cafe_assortment_counter_intake',{p_actor:actor,p_claim:'counter:'+await sha256(body.claimToken),
     p_location:locationId,p_data:details});
   }else result=await db.rpc('cafe_assortment_staff',{p_actor:actor,p_action:action,p_location:locationId,p_data:details});
  }else{
   let client;
   try{client=await assortmentClient(body);}
   catch{return reply({ok:false,code:'ASSORTMENT_ACCESS'},403);}
   if(action==='claim'){
    if(!claimToken(body.claimToken)||typeof details.requestId!=='string'||!uuid.test(details.requestId))
     return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},400);
    result=await db.rpc('cafe_assortment_claim',{p_client:client.key,p_claim:'counter:'+await sha256(body.claimToken),
     p_location:locationId,p_request:details.requestId});
   }else result=await db.rpc('cafe_assortment_customer',
    {p_client:client.key,p_actor:client.actor,p_action:action,p_location:locationId,p_data:details});
  }
  if(result.error){
   const code=result.error.message as keyof typeof paths;
   if(Object.hasOwn(paths,code))return reply({ok:false,code},paths[code]);
   if(/^22|^23/.test(result.error.code))return reply({ok:false,code:'ASSORTMENT_INVALID_REQUEST'},422);
   console.error('Cafe assortment RPC',action,result.error.code);
   return reply({ok:false,code:'ASSORTMENT_ERROR'},503);
  }
  return reply(result.data);
 }catch{return reply({ok:false,code:'ASSORTMENT_ERROR'},503);}
});
