// First-stage network directory and resolver. Read-only; not connected to live checkout until integration tests pass.
import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {available,publicBranch,selectBranch,validPoint, type Branch, type Mode} from './routing.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET,POST,OPTIONS','Access-Control-Allow-Headers':'content-type','Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'};
function reply(data:unknown,status=200){return new Response(JSON.stringify(data),{status,headers});}
const coordinate=(v:unknown)=>typeof v==='number'?v:typeof v==='string'&&v.trim()!==''?Number(v):null;
Deno.serve(async (req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(!['GET','POST'].includes(req.method))return reply({ok:false,code:'METHOD_NOT_ALLOWED'},405);
 let params:{mode:Mode;point?:unknown;requestedId?:string}={mode:'browse'};
 if(req.method==='POST'){
  try{
   const raw=await req.text();if(raw.length>2048)return reply({ok:false,code:'INVALID_REQUEST'},400);
   const data=JSON.parse(raw);
   if(!data||!['browse','delivery','pickup'].includes(data.mode)||data.point!=null&&!validPoint(data.point)
      ||data.requestedId!=null&&(typeof data.requestedId!=='string'||data.requestedId.length>64))return reply({ok:false,code:'INVALID_REQUEST'},400);
   params=data;
  }catch{return reply({ok:false,code:'INVALID_REQUEST'},400);}
 }
 const url=Deno.env.get('SUPABASE_URL'),key=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 if(!url||!key)return reply({ok:false,code:'NETWORK_UNAVAILABLE'},503);
 try{
  const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const [locationResult,staffResult]=await Promise.all([
   db.from('locations').select('id,name,address,latitude,longitude,delivery_zone,is_active,ready_stock_enabled,cafe_stock_checks_paused')
     .eq('location_type','cafe').eq('is_active',true),
   db.from('cafe_staff').select('location_id').eq('is_active',true)
  ]);
  if(locationResult.error||staffResult.error)return reply({ok:false,code:'NETWORK_UNAVAILABLE'},503);
  const staffed=new Set(staffResult.data.map(row=>row.location_id));
  const rows:Branch[]=locationResult.data.map(row=>({
   id:row.id,name:row.name,address:row.address,latitude:coordinate(row.latitude),longitude:coordinate(row.longitude),
   zone:row.delivery_zone,active:row.is_active,staffed:staffed.has(row.id),
   stockReady:row.ready_stock_enabled===true&&row.cafe_stock_checks_paused!==true,
   acceptsDelivery:Array.isArray(row.delivery_zone)&&row.delivery_zone.length>=3,
   acceptsPickup:true
  }));
  if(req.method==='GET')return reply({ok:true,branches:rows.filter(available).map(publicBranch)});
  // The current GPS point need not be submitted unless the user grants permission.
  // No requests, orders, customer addresses or location history are written.
  const selected=selectBranch(rows,{mode:params.mode,point:validPoint(params.point)?params.point:null,requestedId:params.requestedId});
  return reply({ok:true,...selected});
 }catch{return reply({ok:false,code:'NETWORK_UNAVAILABLE'},503);}
});
