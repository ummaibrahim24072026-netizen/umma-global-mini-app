// AllinGo official documented sandbox transport probe; NOT a direct Green API.
// No booking, real orders, customer addresses, or production credentials are allowed.
// Docs: https://docs.allingo.vn/vi/quickstart and /vi/authentication
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const base='https://pro.allingo.vn/api/v1';
export function makeSandboxClient({appId,appSecret,fetcher=fetch,now=()=>Date.now()}={}){
 if(!/^app_test_[A-Za-z0-9_-]+$/.test(appId||'')||!/^sk_test_[A-Za-z0-9_-]+$/.test(appSecret||''))throw Error('Test credentials required; live credentials are rejected');
 let token=null,expires=0,inFlight=null;
 async function post(path,body,bearer){
  const response=await fetcher(base+path,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('AllinGo HTTP '+response.status);
  return response.json();
 }
 async function authenticate(){
  if(token&&expires>now()+60000)return token;
  if(!inFlight)inFlight=(async()=>{
   const result=await post('/oauth/token',{grant_type:'client_credentials',app_id:appId,app_secret:appSecret});
   if(typeof result.access_token!=='string'||result.access_token.length<10||String(result.token_type).toLowerCase()!=='bearer'||!Number.isFinite(result.expires_in)||result.expires_in<=0)throw Error('Invalid authentication response');
   token=result.access_token;expires=now()+Math.min(result.expires_in,3600)*1000;
   return token;
  })().finally(()=>{inFlight=null;});
  return inFlight;
 }
 async function quoteSynthetic(){
  // Synthetic public-area points in Nha Trang; not a customer order.
  return post('/inquiries',{type:'on_demand',pickup:{location:{lat:12.280000,lng:109.200000}},dropoff:{location:{lat:12.270000,lng:109.195000}},package:{weight:1.0,length:20,width:15,height:10}},await authenticate());
 }
 return {authenticate,quoteSynthetic};
}
export async function selfTest(){
 const calls=[];
 const client=makeSandboxClient({appId:'app_test_fixture',appSecret:'sk_test_fixture',fetcher:async(url,opts)=>{
  calls.push({url,method:opts.method,body:JSON.parse(opts.body),auth:opts.headers.Authorization,redirect:opts.redirect});
  return new Response(JSON.stringify(url.endsWith('/oauth/token')?{access_token:'fixture-token-test',token_type:'Bearer',expires_in:3600,scope:'delivery'}:{fixture:true}),{status:200});
 }});
 await Promise.all([client.quoteSynthetic(),client.quoteSynthetic()]);
 assert.equal(calls.filter(c=>c.url.endsWith('/oauth/token')).length,1);
 for(const c of calls.filter(c=>c.url.endsWith('/inquiries'))){assert.equal(c.auth,'Bearer fixture-token-test');assert.equal(c.body.type,'on_demand');assert.equal(c.body.pickup.location.lat,12.28);assert.equal(c.redirect,'error');}
 assert.throws(()=>makeSandboxClient({appId:'app_live_fixture',appSecret:'sk_live_fixture'}));
 assert.ok(calls.every(c=>!c.url.endsWith('/orders')));
 const fail=makeSandboxClient({appId:'app_test_fixture',appSecret:'sk_test_fixture',fetcher:async()=>new Response('sensitive detail',{status:401})});
 await assert.rejects(fail.quoteSynthetic(),/^Error: AllinGo HTTP 401$/);
 return 'PASS: documented sandbox request, cached token, concurrent auth, no live credentials, no booking, sanitized HTTP errors';
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.argv.includes('--self-test'))console.log(await selfTest());
 else {
  const client=makeSandboxClient({appId:process.env.ALLINGO_TEST_APP_ID,appSecret:process.env.ALLINGO_TEST_APP_SECRET});
  const result=await client.quoteSynthetic();
  // Never log access tokens or full provider responses. This is connectivity only.
  console.log(JSON.stringify({mode:'sandbox',inquiryResponded:result!==null&&typeof result==='object',responseKeys:Object.keys(result||{}),note:'Simulator only; not a live Green quote.'}));
 }
}
