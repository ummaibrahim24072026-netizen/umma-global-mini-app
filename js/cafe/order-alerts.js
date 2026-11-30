/* Permission is requested only by a tap. Secrets and order capabilities never enter push URLs. */
(()=>{'use strict';
const API='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-push',key='umma:order-alerts:v1';
let resetEpoch='';let ignoreHistory=false;try{resetEpoch=localStorage.getItem('umma:cafe-data-epoch')||'';ignoreHistory=!!resetEpoch&&localStorage.getItem('umma:push-data-epoch')!==resetEpoch;}catch{}let enabled=false,audio=null,order=null,subscribed=new Map(),deliveryOrders=[],busy=false;
try{enabled=localStorage.getItem(key)==='on';}catch{}
const ru=()=>document.documentElement.lang==='ru',vi=()=>document.documentElement.lang==='vi';
const text=(r,e,v)=>ru()?r:vi()?v:e;
const root=document.createElement('div');root.className='umma-order-alerts';root.style.padding='14px 0';
const enable=document.createElement('button');enable.type='button';enable.style.cssText='width:100%;min-height:48px;padding:12px;border:1px solid #007c80;border-radius:12px;background:#e7f5f3;color:#075e65;font:700 15px system-ui;white-space:normal';
root.append(enable);
(document.getElementById('syncState')?.parentNode||document.body).append(root);
function render(){
 root.hidden=enabled;
 enable.textContent=text('Включить звук и уведомления','Enable sound and notifications','Bật âm thanh và thông báo');
}
function rememberEnabled(){
 enabled=true;
 try{localStorage.setItem(key,'on');}catch{}
 render();
}
async function unlock(){try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;audio=audio||new C();if(audio.state==='suspended')await audio.resume();}catch{}}
function sound(){try{if(!enabled||!audio||audio.state!=='running')return;const now=audio.currentTime;for(const [offset,freq]of [[0,660],[.18,880]]){const oscillator=audio.createOscillator(),gain=audio.createGain();oscillator.frequency.value=freq;gain.gain.setValueAtTime(0,now+offset);gain.gain.linearRampToValueAtTime(.14,now+offset+.02);gain.gain.exponentialRampToValueAtTime(.001,now+offset+.16);oscillator.connect(gain);gain.connect(audio.destination);oscillator.start(now+offset);oscillator.stop(now+offset+.17);}}catch{}}
async function api(body){const response=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(12000)});const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error||'Push unavailable');return data;}
function bytes(s){const raw=atob(s.replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(raw,c=>c.charCodeAt(0));}
async function register(){
 if(busy||!enabled||!('serviceWorker'in navigator)||!('PushManager'in window)||window.Notification?.permission!=='granted')return;
 const language=document.documentElement.lang;
 const current=[...new Map([order,...deliveryOrders].filter(value=>value?.id&&value.requestKey)
  .map(value=>[value.id,value])).values()].filter(value=>subscribed.get(value.id)!==language);
 if(!current.length)return;
 busy=true;
 try{
  const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error('Worker timeout')),12000))]);
  const config=await api({action:'config'});
  const subscription=await registration.pushManager.getSubscription()||await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes(config.publicKey)});
  await Promise.allSettled(current.map(async value=>{
   await api({action:'subscribe',orderId:value.id,requestKey:value.requestKey,subscription:subscription.toJSON(),language});
   subscribed.set(value.id,language);
  }));
 }catch{/* Retry when the order is next refreshed. */}finally{busy=false;}
}
enable.onclick=async()=>{
 if(enabled)return;
 rememberEnabled();
 try{
  const permission=('Notification'in window&&'PushManager'in window&&'serviceWorker'in navigator)?window.Notification.requestPermission():Promise.resolve('unsupported');
  await unlock();
  sound();
  if(await permission==='granted')await register();
 }catch{/* Foreground alerts stay enabled when the browser cannot grant push permission. */}
};
window.addEventListener('storage',event=>{
 if(event.key!==key||event.newValue!=='on'||enabled)return;
 enabled=true;
 render();
 void register();
});
document.addEventListener('pointerdown',()=>{if(enabled)void unlock();},{passive:true});
function workerMessage(type,payload={}){navigator.serviceWorker?.controller?.postMessage({type,...payload});}
function badge(count){
 count=Number(count)||0;
 if(navigator.serviceWorker?.controller)workerMessage('UMMA_BADGE',{count});
 else try{const p=count?navigator.setAppBadge?.(count):navigator.clearAppBadge?.();p?.catch(()=>{});}catch{}
}
function ingest(messages){if(ignoreHistory)return;for(const m of messages||[])if(m.order)window.ummaOrderInbox?.publish(m.order);}
navigator.serviceWorker?.addEventListener('message',event=>{
 const message=event.data;
 if(message?.type==='UMMA_PUSH_RESET'){
  try{localStorage.setItem('umma:push-data-epoch',resetEpoch);}catch{}
  ignoreHistory=false;
  window.ummaOrderInbox?.reset();
 }else if(message?.type==='UMMA_ORDER_PUSH'){
  ingest([message.payload]);
 }else if(message?.type==='UMMA_PUSH_HISTORY'){
  ingest(message.messages);
 }else if(message?.type==='UMMA_OPEN_INBOX'&&!document.body.classList.contains('public-cafe-menu')){
  window.ummaOrderInbox?.open();
 }
});
if('serviceWorker'in navigator){navigator.serviceWorker.ready.then(()=>{workerMessage(ignoreHistory?'UMMA_RESET':'UMMA_GET_HISTORY');}).catch(()=>{});navigator.serviceWorker.addEventListener('controllerchange',()=>workerMessage(ignoreHistory?'UMMA_RESET':'UMMA_GET_HISTORY'));}
window.addEventListener('umma-menu:languagechange',()=>{render();void register();});
window.ummaOrderAlerts={enabled:()=>enabled,setDeliveryOrders(values){deliveryOrders=values;void register();},enableGranted(){if(window.Notification?.permission!=='granted')return;rememberEnabled();void register();},reset(){ignoreHistory=true;try{resetEpoch=localStorage.getItem('umma:cafe-data-epoch')||'';}catch{}order=null;deliveryOrders=[];subscribed.clear();workerMessage('UMMA_RESET');},setOrder(value){order=value;void register();},sound,badge,controls:root};render();
})();
