// Sandbox connectivity diagnostic only. No order creation, no customer data.
// The test app identifier is public metadata from the owner's developer portal.
const defaultAppId='app_test_07471c702f42c09c056bc207d8ad7801';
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
 const appId=Deno.env.get('ALLINGO_TEST_APP_ID')||defaultAppId;
 const secret=Deno.env.get('ALLINGO_TEST_APP_SECRET');
 if(!secret)return reply({ok:false,mode:'sandbox',code:'TEST_SECRET_NOT_CONFIGURED'},503);
 if(!/^app_test_[A-Za-z0-9_-]+$/.test(appId)||!/^sk_test_[A-Za-z0-9_-]+$/.test(secret))return reply({ok:false,mode:'sandbox',code:'TEST_CREDENTIALS_REQUIRED'},400);
 try{
  const response=await fetch('https://pro.allingo.vn/api/v1/oauth/token',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({grant_type:'client_credentials',app_id:appId,app_secret:secret}),signal:AbortSignal.timeout(12000)});
  if(!response.ok)return reply({ok:false,mode:'sandbox',code:'AUTH_REJECTED',providerStatus:response.status},502);
  const data=await response.json();
  if(typeof data.access_token!=='string'||data.access_token.length<10||String(data.token_type).toLowerCase()!=='bearer')return reply({ok:false,mode:'sandbox',code:'INVALID_AUTH_RESPONSE'},502);
  return reply({ok:true,mode:'sandbox',authenticated:true});
 }catch{return reply({ok:false,mode:'sandbox',code:'PROVIDER_UNAVAILABLE'},502);}
});
