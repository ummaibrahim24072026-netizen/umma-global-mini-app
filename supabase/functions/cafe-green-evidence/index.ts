import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {verifyWebStaffSession} from '../_shared/web-staff-auth.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'content-type','Access-Control-Allow-Methods':'POST,OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const bucket='green-delivery-evidence',table='cafe_green_delivery_evidence',limit=2097152;
const eligible=(o:any)=>o?.order_type==='delivery'&&o.source_module==='cafe'&&o.dispatch_mode==='manual'&&o.requires_prepayment===true&&o.customer_telegram_id==null&&o.courier_telegram_id==null&&['customer','staff'].includes(o.created_via)&&o.payment_status==='paid'&&o.status!=='cancelled'&&['awaiting','booked','assigned','arrived','picked_up','delivered'].includes(o.green_sm_stage);
const guestVisible=(kind:string,stage:string)=>kind==='pickup'?['picked_up','delivered'].includes(stage):stage==='delivered';
const canUpload=(kind:string,stage:string)=>kind==='pickup'?['arrived','picked_up'].includes(stage):stage==='picked_up';
async function limitedBody(req:Request){
 const reader=req.body?.getReader();if(!reader)throw Error('BODY_REQUIRED');
 const decoder=new TextDecoder();let size=0,raw='';
 try{while(true){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>2900000){await reader.cancel();throw Error('BODY_LIMIT');}raw+=decoder.decode(value,{stream:true});}raw+=decoder.decode();return JSON.parse(raw);}finally{reader.releaseLock();}
}
function decodePhoto(b:any){
 if(!['image/jpeg','image/png'].includes(b.mime)||typeof b.image!=='string'||b.image.length>Math.ceil(limit/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(b.image))throw Error('INVALID_PHOTO');
 const bytes=Uint8Array.from(atob(b.image),c=>c.charCodeAt(0));
 if(bytes.length<16||bytes.length>limit)throw Error('INVALID_PHOTO');
 const jpeg=bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&bytes.at(-2)===255&&bytes.at(-1)===217;
 const png=[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
 if(b.mime==='image/jpeg'?!jpeg:!png)throw Error('INVALID_PHOTO');
 return bytes;
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({ok:false},405);
 try{
  const b=await limitedBody(req);
  if(!b||!uuid(b.orderId)||!['guestList','staffList','staffUpload'].includes(b.action))return reply({ok:false,code:'INVALID_REQUEST'},400);
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  let actor:number|null=null;
  if(b.action==='guestList'){
   if(!uuid(b.requestKey))return reply({ok:false},403);
   const g=await db.rpc('cafe_guest_order_status',{p_request_key:b.requestKey,p_order_id:b.orderId});
   if(g.error||!g.data?.ok)return reply({ok:false},403);
  }else{
   if(typeof b.initData!=='string')return reply({ok:false},403);
   try{actor=await verifyWebStaffSession(db,b.initData);}catch{return reply({ok:false},403);}
   if(!Number.isSafeInteger(actor))return reply({ok:false},403);
  }
  const {data:o,error}=await db.from('cafe_orders').select('id,location_id,source_module,order_type,dispatch_mode,requires_prepayment,customer_telegram_id,courier_telegram_id,created_via,payment_status,status,green_sm_stage').eq('id',b.orderId).maybeSingle();
  if(error)throw error;if(!eligible(o))return reply({ok:false,code:'EVIDENCE_UNAVAILABLE'},404);
  if(actor!==null){
   const {data:u,error:ue}=await db.from('telegram_users').select('role,is_active').eq('telegram_id',actor).maybeSingle();
   if(ue||!u?.is_active)return reply({ok:false},403);
   if(u.role!=='super_admin'){
    const {data:s,error:se}=await db.from('cafe_staff').select('staff_role').eq('telegram_id',actor).eq('location_id',o.location_id).eq('is_active',true).in('staff_role',['manager','cashier','waiter']).limit(1);
    if(se||!s?.length)return reply({ok:false},403);
   }
  }
  if(b.action==='staffUpload'){
   if(!['pickup','dropoff'].includes(b.kind)||o.status!=='ready'||!canUpload(b.kind,o.green_sm_stage))return reply({ok:false,code:'WRONG_STAGE'},409);
   const prior=await db.from(table).select('kind').eq('order_id',o.id).eq('kind',b.kind).maybeSingle();
   if(prior.error)throw prior.error;if(prior.data)return reply({ok:false,code:'PHOTO_ALREADY_SAVED'},409);
   let bytes;try{bytes=decodePhoto(b);}catch{return reply({ok:false,code:'INVALID_PHOTO'},400);}
   const path=o.id+'/'+b.kind+'/'+crypto.randomUUID()+(b.mime==='image/jpeg'?'.jpg':'.png');
   const uploaded=await db.storage.from(bucket).upload(path,bytes,{contentType:b.mime,upsert:false});
   if(uploaded.error)throw uploaded.error;
   const saved=await db.from(table).insert({order_id:o.id,kind:b.kind,object_path:path,uploaded_by:actor,source:'staff_upload'});
   if(saved.error){await db.storage.from(bucket).remove([path]);if(saved.error.code==='23505')return reply({ok:false,code:'PHOTO_ALREADY_SAVED'},409);throw saved.error;}
   return reply({ok:true,kind:b.kind,source:'staff_upload'});
  }
  const found=await db.from(table).select('kind,object_path,created_at,source').eq('order_id',o.id);
  if(found.error)throw found.error;
  const photos=[];
  for(const photo of found.data||[]){
   if(b.action==='guestList'&&!guestVisible(photo.kind,o.green_sm_stage))continue;
   if(!photo.object_path.startsWith(o.id+'/'+photo.kind+'/'))continue;
   const signed=await db.storage.from(bucket).createSignedUrl(photo.object_path,60);
   if(signed.error)continue;
   photos.push({kind:photo.kind,url:signed.data.signedUrl,createdAt:photo.created_at,source:photo.source});
  }
  return reply({ok:true,photos,stage:o.green_sm_stage});
 }catch{return reply({ok:false,code:'EVIDENCE_SERVICE_UNAVAILABLE'},503);}
});
