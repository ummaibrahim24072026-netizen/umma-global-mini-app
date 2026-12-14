// Live connectivity diagnostic only. No booking, no customer data, no payment.
const reply=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store'}});
Deno.serve(async (req:Request)=>{
 if(req.method!=='POST')return reply({ok:false},405);
 const serviceKey=Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
 // Opaque Supabase secret API keys are not JWTs. Match only the actual
 // server-injected default secret (never a prefix, publishable key or claim).
 let defaultSecret='';
 try{
  const configured=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}');
  if(typeof configured.default==='string'&&configured.default.startsWith('sb_secret_'))defaultSecret=configured.default;
 }catch{/* fail closed */}
 const apikey=req.headers.get('apikey');
 const authorized=Boolean(defaultSecret&&apikey===defaultSecret)||
  Boolean(serviceKey&&req.headers.get('Authorization')==='Bearer '+serviceKey);
 if(!authorized)return reply({ok:false,code:'SUPABASE_AUTH_REQUIRED'},403);
 // Public application identifier from the owner's Allingo portal; not a secret.
 const appId=Deno.env.get('ALLINGO_LIVE_APP_ID')||'app_live_c0ecd3457637133c2c4850f2793f8f87';
 const secret=Deno.env.get('ALLINGO_LIVE_APP_SECRET');
 let action;
 try{const raw=await req.text();if(raw.length>256)return reply({ok:false,code:'INVALID_REQUEST'},400);action=raw?JSON.parse(raw).action:undefined;}catch{return reply({ok:false,code:'INVALID_REQUEST'},400);}
 if(action==='config')return reply({ok:true,mode:'live',appIdConfigured:Boolean(appId),appSecretConfigured:Boolean(secret),liveCredentialFormat:Boolean(appId&&secret&&/^app_live_[A-Za-z0-9_-]+$/.test(appId)&&/^sk_live_[A-Za-z0-9_-]+$/.test(secret))});
 if(!['auth','quote','quote_danang'].includes(action))return reply({ok:false,code:'INVALID_ACTION'},400);
 if(!appId||!secret)return reply({ok:false,mode:'live',code:'LIVE_CREDENTIALS_NOT_CONFIGURED'},503);
 if(!/^app_live_[A-Za-z0-9_-]+$/.test(appId)||!/^sk_live_[A-Za-z0-9_-]+$/.test(secret))return reply({ok:false,mode:'live',code:'LIVE_CREDENTIALS_REQUIRED'},400);
 try{
  const response=await fetch('https://pro.allingo.vn/api/v1/oauth/token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credentials',app_id:appId,app_secret:secret}),signal:AbortSignal.timeout(12000)});
  if(!response.ok)return reply({ok:false,mode:'live',code:'AUTH_REJECTED',providerStatus:response.status},502);
  const data=await response.json();
  if(typeof data.access_token!=='string'||data.access_token.length<10||String(data.token_type).toLowerCase()!=='bearer')return reply({ok:false,mode:'live',code:'INVALID_AUTH_RESPONSE'},502);
  if(action==='auth')return reply({ok:true,mode:'live',authenticated:true,providerStatus:response.status});
  // Explicit quote-only requests: original Nha Trang route or a Da Nang control.
  // Allingo lists Da Nang among its Green partner cities; no carrier filter guessed.
  const route=action==='quote_danang'?{city:'Da Nang',pickup:{lat:16.0678,lng:108.2208},dropoff:{lat:16.0578,lng:108.2160}}:{city:'Nha Trang',pickup:{lat:12.280000,lng:109.200000},dropoff:{lat:12.270000,lng:109.195000}};
  const quote=await fetch('https://pro.allingo.vn/api/v1/inquiries',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.access_token},body:JSON.stringify({type:'on_demand',pickup:{location:route.pickup},dropoff:{location:route.dropoff},package:{weight:1.0,length:20,width:15,height:10}}),signal:AbortSignal.timeout(12000)});
  if(!quote.ok)return reply({ok:false,mode:'live',authenticated:true,code:'INQUIRY_REJECTED',providerStatus:quote.status},502);
  const result=await quote.json();
  if(!result||typeof result!=='object')return reply({ok:false,mode:'live',authenticated:true,code:'INVALID_INQUIRY_RESPONSE'},502);
  // Report numeric fare candidates with their field paths, not a presumed schema.
  // Quote candidates are diagnostic only, never applied to checkout.
  const fareFields:{field:string,value:number}[]=[];
  function scan(value:unknown,path:string,depth:number){
   if(depth>5||fareFields.length>=20||!value||typeof value!=='object')return;
   for(const [key,item] of Object.entries(value)){
    if(!/^[a-zA-Z0-9_-]{1,50}$/.test(key))continue;
    const field=path?path+'.'+key:key;
    if(typeof item==='number'&&Number.isFinite(item)&&item>=0&&item<=100000000&&/^(?:price|fee|cost|fare|amount|total)(?:[_A-Z].*)?$/i.test(key)&&fareFields.length<20)fareFields.push({field,value:item});
    else if(item&&typeof item==='object')scan(item,field,depth+1);
   }
  }
  scan(result,'',0);
  // Only bounded, explicitly selected metadata from each quote.
  // Do not emit raw responses, contact/address data, or credentials.
  const quotes=Array.isArray(result.quotes)?result.quotes:[];
  const safeLabel=(v:unknown)=>typeof v==='string'&&v.length<=100&&/^[\p{L}\p{N} _().&+/-]+$/u.test(v)&&!/(?:^|\s)(?:sk_|sb_secret_|whsec_|Bearer\s|eyJ)/i.test(v)?v:undefined;
  const quoteSummaries=quotes.slice(0,20).map((q:unknown,index:number)=>{
   const v=q&&typeof q==='object'?q as Record<string,unknown>:{};
   const fields:Record<string,string>={};
   const allowed=['carrier','carrier_code','carrierCode','carrier_name','carrierName','provider','provider_code','providerCode','provider_name','providerName','service','service_code','serviceCode','service_name','serviceName','service_type','serviceType','currency'];
   for(const k of allowed){
    const label=safeLabel(v[k]);if(label!==undefined)fields[k]=label;
    else if(v[k]&&typeof v[k]==='object'){
     const inner=v[k] as Record<string,unknown>;
     for(const key of ['code','name','type']){const nested=safeLabel(inner[key]);if(nested!==undefined)fields[k+'.'+key]=nested;}
    }
   }
   const price=typeof v.price==='number'&&Number.isSafeInteger(v.price)&&v.price>=0&&v.price<=100000000?v.price:null;
   const currency=safeLabel(v.currency)??null;
   return {index,fields,price,currency,illustrativePriceWith15Percent:currency==='VND'&&price!==null?price+Math.floor((price*15+50)/100):null};
  });
  return reply({ok:true,mode:'live',authenticated:true,inquiryResponded:true,providerStatus:quote.status,route,fareFields,quoteSummaries,quoteCount:quotes.length,note:'Live inquiry diagnostic only; no booking; carrier, coverage and complete charges must be verified before checkout.'});
 }catch{return reply({ok:false,mode:'live',code:'PROVIDER_UNAVAILABLE'},502);}
});
