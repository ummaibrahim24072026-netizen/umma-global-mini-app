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

export async function grabQuote(input:Record<string,unknown>,codAmount=0) {
  const result = await allingo('/inquiries', {...input,...grabOptions,cod_amount:codAmount});
  const quotes = Array.isArray(result.quotes) ? result.quotes : [];
  const matches = quotes.filter(q => q?.service_name==='Grab Express' && q.available!==false &&
    q.currency==='VND' && typeof q.service_id==='string' && /^[a-z0-9_-]{1,96}$/i.test(q.service_id) &&
    Number.isSafeInteger(q.price) && q.price>0 && q.price<=1000000);
  return matches.length===1 ? {serviceId:matches[0].service_id as string, price:matches[0].price as number} : null;
}

const stageByStatus:Record<string,string>={
  queued:'booked',pending_schedule:'booked',courier_assigned:'assigned',driver_assigned:'assigned',
  assigned:'assigned',accepted:'assigned',pending_pick_up:'assigned',courier_to_origin:'to_pickup',
  courier_at_origin:'arrived',arrived:'arrived',arrived_at_pickup:'arrived',driver_arrived:'arrived',
  picked_up:'picked_up',courier_to_destination:'to_destination',delivering:'to_destination',
  in_transit:'to_destination',out_for_delivery:'to_destination',pending_drop_off:'to_destination',
  courier_arrived_destination:'at_destination',courier_waiting_at_destination:'at_destination',
  completed:'delivered',delivered:'delivered',canceled:'cancelled',cancelled:'cancelled',
  return_active:'returning',returning:'returning',return_in_progress:'returning',
  returned:'returned',return_finished:'returned',pickup_failed:'pickup_retry',deliver_failed:'handover_retry',
  failed:'failed',error:'failed',rejected:'failed',undeliverable:'failed',delivery_failed:'failed',booking_failed:'failed',
};
function statusCode(value:unknown){
  return typeof value==='string'?value.toLowerCase().replaceAll('-','_'):'';
}
function knownStage(code:string){
  return Object.hasOwn(stageByStatus,code)?stageByStatus[code]:null;
}
export function grabDriverPhone(value:unknown) {
  if(typeof value!=='string'||value.length>35)return null;
  const phone=value.trim().replace(/^tel:/i,'').replace(/[().\s-]/g,'');
  if(/^0[0-9]{9,10}$/.test(phone))return '+84'+phone.slice(1);
  if(/^84[1-9][0-9]{8,9}$/.test(phone))return '+'+phone;
  return /^\+[1-9][0-9]{7,14}$/.test(phone)?phone:null;
}
export function grabPhotoUrl(value:unknown) {
  if(typeof value!=='string'||value.length>2048) return null;
  try{
    const url=new URL(value);
    return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&url.pathname!=='/'&&
      (url.hostname==='cdn.allingo.vn'||url.hostname==='allingo.s3.ap-southeast-1.amazonaws.com'||url.hostname.endsWith('.grab.com')||url.hostname.endsWith('.grabtaxi.com'))?url.href:null;
  }catch{return null;}
}
export function grabPhotoIdentity(value:unknown){
  const url=grabPhotoUrl(value);
  if(!url)return null;
  const parsed=new URL(url);
  return parsed.origin+parsed.pathname;
}
type TimelineEntry={status:string;stage:string;label:string|null;at:string;images:string[]};
export function grabTimeline(result:any,previous:TimelineEntry[]=[]){
  const events=Array.isArray(result?.events)?result.events:[];
  const stages=new Map(previous.map(event=>[event.status,event]));
  for(const event of events){
    const status=statusCode(event?.status);
    if(!/^[a-z0-9_]{1,60}$/.test(status)||typeof event.scanned_at!=='string'||!Number.isFinite(Date.parse(event.scanned_at)))continue;
    const existing=stages.get(status);
    const incoming=Array.isArray(event.images)?event.images.map(grabPhotoUrl).filter((url:unknown):url is string=>typeof url==='string'):[];
    const unique=new Map<string,string>();
    for(const url of [...(existing?.images||[]),...incoming]){
      const key=grabPhotoIdentity(url);
      if(key)unique.set(key,url);
    }
    const images=[...unique.values()].slice(0,8);
    const at=new Date(event.scanned_at).toISOString();
    stages.set(status,{status,stage:knownStage(status)||'update',
      label:typeof event.status_name==='string'?event.status_name.trim().slice(0,100):null,
      at:existing&&existing.at<at?existing.at:at,images});
  }
  return [...stages.values()].sort((a,b)=>a.at.localeCompare(b.at)).slice(-40);
}

export function grabProgress(order:any) {
  const delivery=order?.delivery;
  const state=statusCode(delivery?.status);
  const status=statusCode(order?.status);
  const orderStage=knownStage(status);
  const deliveryStage=knownStage(state);
  const terminal=['returning','returned','cancelled','failed','delivered'];
  let stage=deliveryStage&&terminal.includes(deliveryStage)?deliveryStage:
    orderStage&&terminal.includes(orderStage)?orderStage:deliveryStage||(delivery?.driver?'assigned':'booked');
  if(['to_pickup','to_destination','at_destination'].includes(stage)){
    stage=stage==='to_pickup'?'assigned':'picked_up';
  }
  const trackingUrl=[delivery?.partner_track_link,delivery?.track_link].find(value=>{
    if(typeof value!=='string'||value.length>1000) return false;
    try{
      const url=new URL(value);
      return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&url.pathname!=='/'&&
        (url.hostname==='grab.com'||url.hostname.endsWith('.grab.com')||url.hostname==='grb.to');
    }catch{return false;}
  })||null;
  const trackingId=typeof order?.track_id==='string'&&/^ALG-[A-Z0-9-]{4,40}$/i.test(order.track_id)?order.track_id:null;
  const allingoUrl=[delivery?.track_link,delivery?.partner_track_link].find(value=>
    typeof value==='string'&&/^https:\/\/business\.allingo\.vn\/track\/ALG-[a-z0-9-]{4,40}$/i.test(value))||
    (trackingId?'https://business.allingo.vn/track/'+trackingId:null);
  const point=delivery?.driver_location;
  const lat=point?.lat ?? point?.latitude, lng=point?.lng ?? point?.longitude;
  const validPoint=['assigned','arrived','picked_up'].includes(stage)&&typeof lat==='number'&&typeof lng==='number'&&
    Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180;
  return {stage,trackingUrl,allingoUrl,trackingId,latitude:validPoint?lat:null,longitude:validPoint?lng:null};

}
