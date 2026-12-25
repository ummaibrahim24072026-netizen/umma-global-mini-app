const googleFinance='https://www.google.com/finance/';
const pairs={
  'RUB-VND':{title:'Russian Ruble / Vietnamese dong',min:10,max:10000},
  'USD-VND':{title:'United States Dollar / Vietnamese dong',min:1000,max:100000},
  'EUR-VND':{title:'Euro / Vietnamese dong',min:1000,max:100000},
  'KZT-VND':{title:'Kazakhstani Tenge / Vietnamese dong',min:1,max:1000},
  'RUB-KZT':{title:'Russian Ruble / Kazakhstani Tenge',min:0.1,max:100},
};
type Pair=keyof typeof pairs;
const maxQuoteAge=72*60*60*1000;
const maxCashQuoteAge=24*60*60*1000;
type Quote={rate:string,quotedAt:string};

export function parseGoogleRate(html:string, pair:Pair, now=Date.now()):Quote|null {
 const {title,min,max}=pairs[pair];
 // Google moved the instrument name from the quote header's div into an h1.
 const heading=html.indexOf(title+'</h1>');
 const currency=heading>=0?heading:html.indexOf(title+'</div>');
 if(currency<0)return null;
 const header=html.slice(currency,currency+4000);
 const rate=header.match(/<span jsname="Pdsbrc"[^>]*><span>([\d,]+(?:\.\d{1,8})?)<\/span>/)?.[1]?.replaceAll(',','');
 const time=header.match(/>([A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}:\d{2})\s+([AP]M) UTC<\/div>/);
 if(!rate||!time||+rate<min||+rate>max)return null;
 const year=new Date(now).getUTCFullYear();
 const timestamp=[year,year-1].map(y=>Date.parse(time[1].replace(',',', '+y+',')+' '+time[2]+' UTC'))
  .find(t=>t<=now+60_000&&now-t<=maxQuoteAge);
 return timestamp===undefined?null:{rate,quotedAt:new Date(timestamp).toISOString()};
}

const cache=new Map<Pair,{quote:Quote,until:number}>();
const fetching=new Map<Pair,Promise<Quote|null>>();
async function fetchGoogleRate(pair:Pair, path:string):Promise<Quote|null> {
 try{
  const res=await fetch(googleFinance+path.replace('{pair}',pair),{
   headers:{
    'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
    'Accept-Language':'en-US,en;q=0.9',
   },
   signal:AbortSignal.timeout(6000),
  });
  return res.ok?parseGoogleRate(await res.text(),pair):null;
 }catch{
  return null;
 }
}

async function googleRate(pair:Pair):Promise<Quote|null> {
 const cached=cache.get(pair);
 if(cached&&Date.now()<cached.until)return cached.quote;
 const pending=fetching.get(pair);
 if(pending)return pending;
 const request=(async()=>{
  const cash=pair==='USD-VND'||pair==='EUR-VND';
  const maxAge=cash?maxCashQuoteAge:maxQuoteAge;
  const variants=['quote/{pair}?hl=en','beta/quote/{pair}?hl=en'];
  for(const path of variants){
   const quote=await fetchGoogleRate(pair,path);
   const now=Date.now();
   if(!quote||now-Date.parse(quote.quotedAt)>=maxAge)continue;
   cache.set(pair,{quote,until:Math.min(now+300000,Date.parse(quote.quotedAt)+maxAge)});
   return quote;
  }
  // A provider refresh failure is not a new quote. For USD/EUR only, a previously
  // verified quote may be reused within the existing 24-hour limit. Keep its
  // original timestamp and retry the provider soon; never invent or extend a rate.
  const now=Date.now();
  if(cash&&cached&&now-Date.parse(cached.quote.quotedAt)<maxAge){
   cache.set(pair,{quote:cached.quote,until:Math.min(now+30000,Date.parse(cached.quote.quotedAt)+maxAge)});
   return cached.quote;
  }
  return null;
 })().finally(()=>fetching.delete(pair));
 fetching.set(pair,request);
 return request;
}

const rubleQuote=(quote:Quote|null)=>quote&&{vndPerRub:quote.rate,quotedAt:quote.quotedAt};
export function parseRubleQuote(html:string, now=Date.now()){
 return rubleQuote(parseGoogleRate(html,'RUB-VND',now));
}

export const googleRubleQuote=async()=>rubleQuote(await googleRate('RUB-VND'));

export async function googleTengeQuote(){
 const direct=await googleRate('KZT-VND');
 if(direct)return {vndPerKzt:direct.rate,quotedAt:direct.quotedAt};
 // Keep the older timestamp when a cross rate is needed.
 const [vnd,kzt]=await Promise.all([googleRate('RUB-VND'),googleRate('RUB-KZT')]);
 if(!vnd||!kzt)return null;
 const vndPerKzt=Number(vnd.rate)/Number(kzt.rate);
 if(!Number.isFinite(vndPerKzt)||vndPerKzt<1||vndPerKzt>1000)return null;
 return {vndPerKzt:vndPerKzt.toFixed(8),quotedAt:vnd.quotedAt<kzt.quotedAt?vnd.quotedAt:kzt.quotedAt};
}

export async function googleCashQuote(currency:'USD'|'EUR'){
 const quote=await googleRate(currency==='USD'?'USD-VND':'EUR-VND');
 if(!quote)return null;
 return {currency,vndPerUnit:Number(quote.rate),quotedAt:quote.quotedAt,source:'Google Finance'};
}

// Shared with staff counter payments: prefer Google, then validated independent fallback.
async function primaryPaymentQuote(method:string){
 if(method==='sber'){
  const quote=await googleRubleQuote();
  return quote&&{currency:'RUB',vndPerUnit:Number(quote.vndPerRub),quotedAt:quote.quotedAt,source:'Google Finance'};
 }
 if(method==='kaspi'){
  const quote=await googleTengeQuote();
  return quote&&{currency:'KZT',vndPerUnit:Number(quote.vndPerKzt),quotedAt:quote.quotedAt,source:'Google Finance'};
 }
 if(method==='usd'||method==='eur')return googleCashQuote(method==='usd'?'USD':'EUR');
 return null;
}
type GuestQuote={currency:string,vndPerUnit:number,quotedAt:string,source:string};
const guestFxCache=new Map<string,{quote:GuestQuote,until:number}>();
const guestFxRequests=new Map<string,Promise<GuestQuote|null>>();
let backupFx: {rates:Record<string,number>,quotedAt:string,until:number}|null=null;
let backupRequest:Promise<typeof backupFx>|null=null;
async function backupRates(){
 if(backupFx&&Date.now()<backupFx.until)return backupFx;
 if(backupRequest)return backupRequest;
 backupRequest=(async()=>{
  try{
   const res=await fetch('https://open.er-api.com/v6/latest/USD',{signal:AbortSignal.timeout(5000)});
   if(!res.ok)return null;
   const data=await res.json();
   const timestamp=Number(data.time_last_update_unix)*1000;
   if(data.result!=='success'||data.base_code!=='USD'||!Number.isFinite(timestamp)||timestamp>Date.now()+60000||Date.now()-timestamp>=72*3600000)return null;
   backupFx={rates:data.rates,quotedAt:new Date(timestamp).toISOString(),until:Date.now()+3600000};
   return backupFx;
  }catch{return null;}
 })().finally(()=>{backupRequest=null;});
 return backupRequest;
}
export async function paymentQuote(method:string):Promise<GuestQuote|null>{
 if(!['sber','kaspi','usd','eur'].includes(method))return null;
 const cached=guestFxCache.get(method),age=method==='usd'||method==='eur'?86400000:72*3600000;
 if(cached&&Date.now()<cached.until)return cached.quote;
 const pending=guestFxRequests.get(method);if(pending)return pending;
 const task=(async()=>{
  // Start the independent backup at the same time, but prefer Google Finance.
  const backup=backupRates();
  const primary=await Promise.race([primaryPaymentQuote(method),new Promise<null>(resolve=>setTimeout(()=>resolve(null),8500))]);
  if(primary){guestFxCache.set(method,{quote:primary,until:Math.min(Date.now()+300000,Date.parse(primary.quotedAt)+age)});return primary;}
  const rates=await backup;
  const currency=method==='sber'?'RUB':method==='kaspi'?'KZT':method.toUpperCase();
  const bounds=currency==='RUB'?[10,10000]:currency==='KZT'?[1,1000]:[1000,100000];
  const rate=rates?Number(rates.rates.VND)/Number(rates.rates[currency]):NaN;
  if(rates&&Date.now()-Date.parse(rates.quotedAt)<age&&Number.isFinite(rate)&&rate>=bounds[0]&&rate<=bounds[1]){
   const quote={currency,vndPerUnit:Number(rate.toFixed(8)),quotedAt:rates.quotedAt,source:'ExchangeRate-API'};
   guestFxCache.set(method,{quote,until:Math.min(Date.now()+300000,Date.parse(quote.quotedAt)+age)});return quote;
  }
  return cached&&Date.now()-Date.parse(cached.quote.quotedAt)<age?cached.quote:null;
 })().finally(()=>guestFxRequests.delete(method));
 guestFxRequests.set(method,task);return task;
}
