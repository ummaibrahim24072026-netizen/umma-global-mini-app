import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {verifyWebStaffSession} from '../_shared/web-staff-auth.ts';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'content-type','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function point(lat:unknown,lng:unknown){
 if(lat===null||lng===null||lat===''||lng==='')return null;
 const a=Number(lat),b=Number(lng);
 return Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a)<=90&&Math.abs(b)<=180?{lat:a,lng:b}:null;
}
function selectGrab(result:any){
 const quotes=Array.isArray(result?.quotes)?result.quotes:[];
 const matches=quotes.filter((q:any)=>q?.service_name==='Grab Express'&&q.currency==='VND'&&Number.isSafeInteger(q.price)&&q.price>0&&q.price<=1000000);
 if(matches.length!==1)return null;
 const n=matches[0].price;
 return {service:'Grab Express',currency:'VND',priceVnd:n,illustrativeFeeVnd:Math.ceil(n*115/100000)*1000,completeFeesVerified:false};
}
function parcel(b:any){
 const weight=b.weight,length=b.length,width=b.width,height=b.height;
 if(![weight,length,width,height].every(n=>typeof n==='number'&&Number.isFinite(n)&&n>0))return null;
 if(weight>20||[length,width,height].some(n=>!Number.isInteger(n)||n>60))return null;
 return {weight,length,width,height};
}
// One short-lived quote-only request per authorized staff/request/parcel in this isolate.
// No quote persistence, order creation, wallet debit, or automatic checkout.
const pending=new Map<string,{at:number,promise:Promise<any>}>();
async function queryGrab(pickup:any,dropoff:any,pkg:any){
 const id=Deno.env.get('ALLINGO_LIVE_APP_ID')||'app_live_c0ecd3457637133c2c4850f2793f8f87',secret=Deno.env.get('ALLINGO_LIVE_APP_SECRET');
 if(!/^app_live_[A-Za-z0-9_-]+$/.test(id)||!secret||!/^sk_live_[A-Za-z0-9_-]+$/.test(secret))return {ok:false,code:'LIVE_CREDENTIALS_REQUIRED'};
 const a=await fetch('https://pro.allingo.vn/api/v1/oauth/token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credentials',app_id:id,app_secret:secret}),signal:AbortSignal.timeout(8000)});
 if(!a.ok)return {ok:false,code:'ALLINGO_AUTH_REJECTED',providerStatus:a.status};
 const t=await a.json();
 if(typeof t.access_token!=='string'||t.access_token.length<10||String(t.token_type).toLowerCase()!=='bearer')return {ok:false,code:'ALLINGO_AUTH_REJECTED'};
 const res=await fetch('https://pro.allingo.vn/api/v1/inquiries',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+t.access_token},body:JSON.stringify({type:'on_demand',pickup:{location:pickup},dropoff:{location:dropoff},package:pkg}),signal:AbortSignal.timeout(10000)});
 if(!res.ok)return {ok:false,code:'ALLINGO_INQUIRY_REJECTED',providerStatus:res.status};
 const q=selectGrab(await res.json());
 return q?{ok:true,mode:'live',quote:q,package:pkg,note:'Preliminary price only; verify total charge and food service before booking.'}:{ok:false,code:'GRAB_EXPRESS_UNAVAILABLE'};
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST')return reply({ok:false},405);
 try{
  const raw=await req.text();if(raw.length>4096)return reply({ok:false},413);
  const b=JSON.parse(raw);
  if(b?.action!=='staffGrabQuote'||!uuid(b.requestKey)||typeof b.initData!=='string')return reply({ok:false,code:'INVALID_REQUEST'},400);
  const pkg=parcel(b);if(!pkg)return reply({ok:false,code:'INVALID_PACKAGE'},400);
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  let actor:number;try{actor=await verifyWebStaffSession(db,b.initData);}catch{return reply({ok:false,code:'STAFF_ACCESS'},403);}
  if(!Number.isSafeInteger(actor))return reply({ok:false,code:'STAFF_ACCESS'},403);
  const listed=await db.rpc('cafe_green_quote_list',{p_actor:actor});
  if(listed.error)throw listed.error;
  const q=listed.data?.requests?.find((v:any)=>v.request_key===b.requestKey);
  if(!q||Date.parse(q.expires_at)<=Date.now())return reply({ok:false,code:'QUOTE_NOT_AVAILABLE'},404);
  const loc=await db.from('locations').select('latitude,longitude,is_active').eq('id',q.location_id).maybeSingle();
  if(loc.error)throw loc.error;
  const pickup=loc.data?.is_active?point(loc.data.latitude,loc.data.longitude):null;
  const dropoff=point(q.latitude,q.longitude);
  if(!pickup||!dropoff)return reply({ok:false,code:'LOCATION_NOT_CONFIGURED'},409);
  const now=Date.now();
  for(const [k,v] of pending)if(now-v.at>30000)pending.delete(k);
  const key=actor+':'+q.request_key+':'+JSON.stringify(pkg);
  let cached=pending.get(key);
  if(!cached){if(pending.size>=100)return reply({ok:false,code:'QUOTE_BUSY'},429);cached={at:now,promise:queryGrab(pickup,dropoff,pkg)};pending.set(key,cached);}
  const data=await cached.promise;
  return reply(data,data.ok?200:502);
 }catch{return reply({ok:false,code:'GRAB_QUOTE_UNAVAILABLE'},503);}
});