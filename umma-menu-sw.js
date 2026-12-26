// Keep live documents and transaction data out of Cache Storage.
const base = new URL(self.registration.scope);
const menuPaths = new Set(['', 'index.html', 'menu', 'menu/', 'menu/index.html', 'order.html', 'kiosk.html'].map(path => new URL(path, base).pathname));
const shellPaths = new Set([...menuPaths, ...['staff.html', 'delivery-tracking.html'].map(path => new URL(path, base).pathname)]);
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('umma-menu-shell-'))
    .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== base.origin) return;
  if (request.mode !== 'navigate') {
    if (!event.clientId || !['script', 'style', 'image'].includes(request.destination)) return;
    event.respondWith(self.clients.get(event.clientId).then(client => {
      // Validate public and staff resources even when Pages serves unchanged asset URLs.
      const isApp = client && shellPaths.has(new URL(client.url).pathname);
      return isApp ? fetch(request, { cache: 'no-cache' }) : fetch(request);
    }));
    return;
  }
  if (!shellPaths.has(url.pathname)) return;

  const cache = menuPaths.has(url.pathname) ? 'no-store' : 'no-cache';
  event.respondWith(fetch(request, { cache }).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>UMMA · Offline</title><main><h1>UMMA</h1><p lang="ru">Нет связи. Проверьте интернет и обновите страницу.</p>' +
    '<p>Offline. Check your connection and reload.</p><p lang="vi">Mất kết nối. Hãy kiểm tra mạng và tải lại trang.</p>' +
    '<button type="button" onclick="location.reload()">Обновить · Reload · Tải lại</button></main>' +
    '<style>body{margin:0;background:#f1fafa;color:#163d3e;font:16px system-ui}main{max-width:32rem;margin:8vh auto;padding:24px}button{min-height:48px;padding:8px 16px;border:0;border-radius:12px;background:#00B8C8;color:white;font:inherit}</style>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
// Push history is separate from the offline shell and survives shell version updates.
const PUSH_CACHE='umma-order-events-v1';
const historyURL=new URL('./__umma_push_history',self.registration.scope).href;
let pushWork=Promise.resolve();
function serial(work){const next=pushWork.then(work);pushWork=next.catch(()=>{});return next;}
async function history(){const cache=await caches.open(PUSH_CACHE),response=await cache.match(historyURL);return response?response.json():{messages:[],count:0};}
async function storeHistory(value){const cache=await caches.open(PUSH_CACHE);await cache.put(historyURL,new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}}));}
const callId=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const orderNumber=value=>/^\d{1,20}$/.test(String(value))?String(value):'';
const callTag=id=>'umma-call:'+id;
const badgeCount=saved=>Math.min(999,(saved.count||0)+(saved.connectCount||0)+(saved.courierCount||0));
async function setBadge(count){try{if(count)await self.navigator.setAppBadge?.(count);else await self.navigator.clearAppBadge?.();}catch{}}
self.addEventListener('push',event=>event.waitUntil(serial(async()=>{
 let payload;try{payload=event.data.json();}catch{payload={title:'UMMA Cafe',body:'Order update'};}
 if(!payload||typeof payload!=='object')payload={title:'UMMA Cafe',body:'Order update'};
 if(payload.kind==='call'&&callId(payload.callId)){
  const icon=new URL('./logo/assets/umma-icon-192.png',base).href;
  await self.registration.showNotification(payload.title||'UMMA',{
   body:payload.body,icon,badge:icon,tag:callTag(payload.callId),vibrate:[350,150,350],
   data:{umma:true,kind:'call',callId:payload.callId,staff:payload.staff===true}
  });
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows){
   const path=new URL(client.url).pathname;
   if(payload.staff===true?path===new URL('staff.html',base).pathname:
    [new URL('menu/',base).pathname,new URL('menu/index.html',base).pathname].includes(path)){
    client.postMessage({type:'UMMA_CALL_PUSH',callId:payload.callId});
   }
  }
  return;
 }
 const saved=await history();
 const kind=payload.kind;
 if(kind==='dish_available'||kind==='special_request'){
  const historyIds=saved.assortment||[];
  if(!payload.eventId||historyIds.includes(payload.eventId))return;
  await self.registration.showNotification(payload.title||'UMMA Cafe',{
   body:payload.body,icon:new URL('./logo/assets/umma-icon-192.png',base).href,
   tag:payload.eventId,...(payload.image?{image:payload.image}:{}),
   data:{umma:true,kind,productId:payload.productId},
  });
  saved.assortment=[...historyIds,payload.eventId].slice(-100);
  await storeHistory(saved);
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  for(const client of windows)client.postMessage({type:'UMMA_ASSORTMENT_PUSH'});
  return;
 }
 const courier=kind==='courier_chat'&&callId(payload.orderId);
 const connect=kind==='connect';
 const duplicate=!!payload.eventId&&saved.messages.some(m=>m.eventId===payload.eventId);
 if((payload.order||connect||courier)&&!duplicate){
  saved.messages.push(payload);
  saved.messages=saved.messages.slice(-100);
  const key=courier?'courierCount':connect?'connectCount':'count';
  saved[key]=Math.min(999,(saved[key]||0)+1);
  await storeHistory(saved);
 }
 await self.registration.showNotification(payload.title||'UMMA Cafe',{
  body:payload.body||'Order update',
  icon:new URL('./logo/assets/umma-icon-192.png',base).href,
  badge:new URL('./logo/assets/umma-icon-192.png',base).href,
  tag:payload.eventId||'umma-order-update',
  silent:duplicate,
  ...((connect||courier)&&!duplicate?{vibrate:[200,100,200]}:{}),
  data:{umma:true,kind,orderNumber:orderNumber(payload.order?.orderNumber),...(courier?{orderId:payload.orderId}:{})}
 });
 await setBadge(badgeCount(saved));
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 const type=courier?'UMMA_COURIER_PUSH':connect?'UMMA_CONNECT_PUSH':'UMMA_ORDER_PUSH';
 for(const client of windows)client.postMessage({type,payload});
})));
self.addEventListener('message',event=>{const data=event.data||{};
 if(data.type==='UMMA_CLOSE_CALL'&&callId(data.callId)){
  event.waitUntil(serial(async()=>{
   const notifications=await self.registration.getNotifications({tag:callTag(data.callId)});
   for(const notification of notifications)notification.close();
  }));
  return;
 }
 if(!['UMMA_GET_HISTORY','UMMA_BADGE','UMMA_CONNECT_BADGE','UMMA_COURIER_BADGE','UMMA_RESET'].includes(data.type))return;event.waitUntil(serial(async()=>{
 const saved=await history();
 if(data.type==='UMMA_RESET'){saved.messages=[];saved.count=0;saved.connectCount=0;saved.courierCount=0;await storeHistory(saved);await setBadge(0);const notifications=await self.registration.getNotifications();for(const n of notifications)if(n.data?.umma)n.close();event.source?.postMessage({type:'UMMA_PUSH_RESET'});return;}
 if(data.type==='UMMA_GET_HISTORY'){event.source?.postMessage({type:'UMMA_PUSH_HISTORY',messages:saved.messages});return;}
 const courier=data.type==='UMMA_COURIER_BADGE',connect=data.type==='UMMA_CONNECT_BADGE';
 const key=courier?'courierCount':connect?'connectCount':'count';
 saved[key]=Math.max(0,Math.min(999,Number(data.count)||0));
 await storeHistory(saved);await setBadge(badgeCount(saved));
 if(!saved[key]){
  const notifications=await self.registration.getNotifications();
  for(const n of notifications)if(n.data?.umma&&!['call','dish_available','special_request'].includes(n.data.kind)&&(n.data.kind==='connect')===connect&&(n.data.kind==='courier_chat')===courier)n.close();
 }
}));});
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{
 const data=event.notification.data||{};
 if(data.kind==='call'&&callId(data.callId)){
  const url=new URL(data.staff?'./staff.html?work=messages':'./menu/',base);
  url.searchParams.set('call',data.callId);
  const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  const existing=windows.find(c=>{
   const u=new URL(c.url);
   return u.origin===url.origin&&
    (u.pathname===url.pathname||(!data.staff&&u.pathname===url.pathname+'index.html'));
  });
  if(existing){
   await existing.focus();
   existing.postMessage({type:'UMMA_OPEN_CALL',callId:data.callId});
  }else await self.clients.openWindow(url.href);
  return;
 }
 if(data.kind==='dish_available'||data.kind==='special_request'){
  const menu=new URL('./menu/',base);
  if(data.kind==='dish_available'&&callId(data.productId))menu.searchParams.set('dish',data.productId);
  else menu.searchParams.set('assortment','1');
  await self.clients.openWindow(menu.href);
  return;
 }
 const connect=data.kind==='connect';
 const courier=data.kind==='courier_chat'&&callId(data.orderId);
 const url=new URL(connect?'./menu/?connect=1':'./menu/?messages=1',base);
 if(courier){
  url.searchParams.delete('messages');
  url.searchParams.set('courierChat',data.orderId);
 }else if(!connect){
  let number=orderNumber(data.orderNumber);
  if(!number&&event.notification.tag){
   // Notifications displayed by an older worker only carry the event ID in their tag.
   const saved=await history().catch(()=>null);
   number=orderNumber(saved?.messages.find(message=>message.eventId===event.notification.tag)?.order?.orderNumber);
  }
  if(number)url.searchParams.set('order',number);
 }
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
 const existing=windows.find(c=>{const u=new URL(c.url);return u.origin===url.origin&&(u.pathname===url.pathname||u.pathname===url.pathname+'index.html');});
 if(connect&&existing){
  await existing.focus();
  existing.postMessage({type:'UMMA_OPEN_CONNECT'});
  return;
 }
 // Load the current menu even if the installed app still has an older page open.
 const navigated=await existing?.navigate(url.href).catch(()=>null);
 if(navigated)await navigated.focus();
 else await self.clients.openWindow(url.href);
})());});
