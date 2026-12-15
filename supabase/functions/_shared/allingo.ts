const base = 'https://pro.allingo.vn/api/v1';
let tokenPromise: Promise<{token:string, expiresAt:number}> | undefined;

export class AllingoError extends Error {
  readonly status:number;
  readonly code:string;
  constructor(status:number,code:string) {
    super(code);
    this.status=status;
    this.code=code;
  }
}

async function read(response:Response) {
  const body = await response.json();
  if (!response.ok) {
    const code = body.error?.code ?? body.code;
    throw new AllingoError(response.status, typeof code === 'string' && /^[a-z0-9_]{1,64}$/i.test(code) ? code : 'provider_error');
  }
  return body;
}

async function authenticate() {
  const appId = Deno.env.get('ALLINGO_LIVE_APP_ID') || 'app_live_c0ecd3457637133c2c4850f2793f8f87';
  const appSecret = Deno.env.get('ALLINGO_LIVE_APP_SECRET');
  if (!appId.startsWith('app_live_') || !appSecret?.startsWith('sk_live_')) throw new Error('allingo_credentials_missing');
  const body = await read(await fetch(base+'/oauth/token', {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(7000),
    headers:{'Content-Type':'application/json'},
    body:JSON.stringify({grant_type:'client_credentials',app_id:appId,app_secret:appSecret}),
  }));
  if (typeof body.access_token !== 'string' || String(body.token_type).toLowerCase() !== 'bearer') throw new Error('allingo_auth_response');
  return {token:body.access_token, expiresAt:Date.now()+1000*Math.min(3300,Math.max(0,Number(body.expires_in || 0)-60))};
}

export async function allingo(path:string, body?:unknown, key?:string) {
  let auth;
  try {
    tokenPromise ??= authenticate();
    auth = await tokenPromise;
    if (auth.expiresAt < Date.now()) {
      tokenPromise = authenticate();
      auth = await tokenPromise;
    }
  } catch (error) {
    tokenPromise = undefined;
    throw error;
  }
  const headers: Record<string,string> = {Authorization:'Bearer '+auth.token};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  const response = await fetch(base+path, {
    method:body===undefined?'GET':'POST', headers, redirect:'error', signal:AbortSignal.timeout(10000),
    body:body===undefined?undefined:JSON.stringify(body),
  });
  if(response.status===401) tokenPromise=undefined;
  return read(response);
}

export const grabOptions = {
  type:'on_demand', delivery_payment_method:'credit', payee:'sender', cod_amount:0, use_insurance:false,
};

export async function grabQuote(input:Record<string,unknown>) {
  const result = await allingo('/inquiries', {...input,...grabOptions});
  const quotes = Array.isArray(result.quotes) ? result.quotes : [];
  const matches = quotes.filter(q => q?.service_name==='Grab Express' && q.available!==false &&
    q.currency==='VND' && typeof q.service_id==='string' && /^[a-z0-9_-]{1,96}$/i.test(q.service_id) &&
    Number.isSafeInteger(q.price) && q.price>0 && q.price<=1000000);
  return matches.length===1 ? {serviceId:matches[0].service_id as string, price:matches[0].price as number} : null;
}

export function grabProgress(order:any) {
  const delivery=order?.delivery;
  const state=String(delivery?.status||'').toLowerCase().replaceAll('-','_');
  const status=String(order?.status||'').toLowerCase();
  const returning=['returning','returned','return_finished','return_in_progress'];
  const failed=['failed','error','rejected','undeliverable','delivery_failed','booking_failed'];
  const cancelled=['canceled','cancelled'];
  let stage='booked';
  if(returning.includes(state)||returning.includes(status)) stage='returning';
  else if(failed.includes(state)||failed.includes(status)) stage='failed';
  else if(cancelled.includes(state)||cancelled.includes(status)) stage='cancelled';
  else if(['delivered','completed'].includes(state)||status==='completed') stage='delivered';
  else if(['picked_up','delivering','in_transit','out_for_delivery','pending_drop_off'].includes(state)) stage='picked_up';
  else if(['arrived','arrived_at_pickup','driver_arrived'].includes(state)) stage='arrived';
  else if(delivery?.driver||['driver_assigned','assigned','accepted','pending_pick_up'].includes(state)) stage='assigned';
  const trackingUrl=[delivery?.partner_track_link,delivery?.track_link].find(value=>{
    if(typeof value!=='string'||value.length>1000) return false;
    try{
      const url=new URL(value);
      return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&url.pathname!=='/'&&
        (url.hostname==='grab.com'||url.hostname.endsWith('.grab.com')||url.hostname==='grb.to'||url.hostname==='business.allingo.vn');
    }catch{return false;}
  })||null;
  const trackingId=typeof order?.track_id==='string'&&/^ALG-[A-Z0-9-]{4,40}$/i.test(order.track_id)?order.track_id:null;
  const point=delivery?.driver_location;
  const lat=point?.lat ?? point?.latitude, lng=point?.lng ?? point?.longitude;
  const validPoint=stage==='picked_up'&&typeof lat==='number'&&typeof lng==='number'&&
    Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
  return {stage,trackingUrl,trackingId,latitude:validPoint?lat:null,longitude:validPoint?lng:null};

}
