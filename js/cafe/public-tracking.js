/* A private token grants read-only access to one order, never a customer's ID. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),I=window.ummaMenuI18n,t=I.t;
const query=new URLSearchParams(location.search), fragment=new URLSearchParams(location.hash.slice(1));
const token=fragment.get('token')||query.get('token')||'';
const grabKey=fragment.get('grab')||query.get('grab')||'';
const grabTracking=Boolean(grabKey);
let requestKey=fragment.get('requestKey')||query.get('requestKey')||'';
let orderId=fragment.get('orderId')||query.get('orderId')||'';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const hex=/^[a-f0-9]{64}$/;
const base='https://zwzojugspldexyyljwpr.supabase.co';
const mapFallback={lat:12.245,lng:109.194};
const mapArchive=new URL('assets/maps/nha-trang-v1.pmtiles',document.baseURI);
// Old tracking links carried only a token. Recover the original order-bound
// checkout key from this device's saved receipt, without ever guessing a key.
if(!grabTracking&&(!requestKey||!orderId)){
 try{
  const stored=[localStorage.getItem('umma-menu-receipt'),sessionStorage.getItem('umma-menu-receipt')];
  for(const store of [localStorage,sessionStorage]){
   const list=JSON.parse(store.getItem('umma-menu-receipts')||'[]');
   if(Array.isArray(list))stored.push(...list);
  }
  const receipts=stored.flatMap(v=>typeof v==='string'?(()=>{try{return [JSON.parse(v)];}catch{return [];}})():[v]);
  const match=receipts.find(o=>o&&o.id&&o.requestKey&&
   (orderId?String(o.id)===orderId:token&&o.trackingToken===token));
  if(match){requestKey=requestKey||match.requestKey;orderId=orderId||match.id;}
 }catch(error){console.warn('Receipt recovery unavailable',error);}
}
// Keep credentials out of future document requests while preserving reload and old links.
if(['token','requestKey','orderId','grab'].some(name=>query.has(name))){
 const url=new URL(location.href);
 for(const name of ['token','requestKey','orderId','grab']){
  if(!fragment.has(name)&&query.has(name))fragment.set(name,query.get(name));
  url.searchParams.delete(name);
 }
 url.hash=fragment.toString();
 history.replaceState(history.state,'',url.href);
}
let road=null,routeRequest=0,routeOrigin=null,etaSeconds=null;
let liveSocket=null,liveChannel='',liveRetry=null,liveSequence=0,liveHeartbeat=null;
let map=null,marker=null,destinationMarker=null,trail=null,lastFix=null,timer=null,controller=null,previous='',data=null,stopped=false,active=false,statusKey='',connectionKey='';
let disconnected=false,refreshQueued=false;
let removeBasemap=null;
// Never use history.back() here: a provider iframe can add its own history entries.
// Use only known UMMA destinations; the return URL must never contain a tracking key.
const staffReturn=query.get('from')==='staff';
function orderReturnUrl(number){
 const url=new URL(staffReturn?'staff.html':'menu/',document.baseURI);
 if(!staffReturn){
  const value=String(number??'');
  url.hash=/^\d{1,15}$/.test(value)?'orders='+value:'orders';
 }
 return url.href;
}
function closeTracking(){
 stopped=true;clearTimeout(timer);controller?.abort();stopRealtime();
 // A staff tracking link normally opens a separate tab; leave the original staff screen intact.
 if(staffReturn)window.close();
 location.replace(orderReturnUrl(data?.number));
}
$('back').href=orderReturnUrl();
$('back').addEventListener('click',event=>{
 event.preventDefault();closeTracking();
});
const terminal=['delivered','completed','cancelled','returned','failed'];
const names={pending:'Заказ отправлен',confirmed:'Заказ принят',preparing:'Готовится',ready:'Заказ готов',waiting_courier:'Ищем курьера',courier_assigned:'Курьер назначен',picked_up:'Курьер в пути',delivered:'Заказ доставлен',completed:'Заказ доставлен',cancelled:'Заказ отменён'};
function isTerminal(d){return terminal.includes(d.state)||terminal.includes(d.orderStatus);}
function point(d){
 const lat=d?.latitude,lng=d?.longitude;
 return Number.isFinite(lat)&&Number.isFinite(lng)&&Math.abs(lat)<=90&&Math.abs(lng)<=180?{lat,lng}:null;
}
// Private Broadcast only wakes up the authorized HTTP reader. Ignore all payload data.
function startRealtime(channel){
 if(channel===liveChannel)return;
 stopRealtime();
 if(typeof channel!=='string'||!/^umma-guest-gps:[a-f0-9]{64}$/.test(channel)||stopped||!window.WebSocket)return;
 liveChannel=channel;
 const endpoint=base.replace(/^https:/,'wss:')+'/realtime/v1/websocket?apikey='+encodeURIComponent('sb_publishable_s2qkY0H-Wb7r9aVkofZIJQ_8SsaQTpC')+'&vsn=1.0.0';
 const topic='realtime:'+channel;
 function connect(){
  if(stopped||document.hidden||!navigator.onLine||liveSocket)return;
  let ws;
  try{ws=new WebSocket(endpoint);}catch{return;}
  liveSocket=ws;
  const send=(target,event,payload)=>ws.send(JSON.stringify({topic:target,event,payload,ref:String(++liveSequence)}));
  ws.onopen=()=>{
   send(topic,'phx_join',{config:{broadcast:{self:false,ack:false},presence:{enabled:false},postgres_changes:[],private:true}});
   liveHeartbeat=setInterval(()=>{if(ws.readyState===1)send('phoenix','heartbeat',{});},25000);
  };
  ws.onmessage=event=>{
   if(liveSocket!==ws)return;
   let message;
   try{message=JSON.parse(event.data);}catch{return;}
   if(message.topic!==topic)return;
   if(message.event==='broadcast'&&message.payload?.event==='position'){
    if(active)refreshQueued=true;
    else void poll();
   }
   if(message.event==='phx_error'||message.event==='phx_close'||
      (message.event==='phx_reply'&&message.payload?.status==='error'))ws.close();
  };
  ws.onclose=()=>{
   if(liveSocket!==ws)return;
   clearInterval(liveHeartbeat);liveHeartbeat=null;liveSocket=null;
   if(!stopped&&!document.hidden)liveRetry=setTimeout(connect,5000);
  };
  ws.onerror=()=>ws.close();
 }
 connect();
}
function stopRealtime(){
 clearTimeout(liveRetry);clearInterval(liveHeartbeat);liveRetry=liveHeartbeat=null;
 const ws=liveSocket;liveSocket=null;liveChannel='';
 ws?.close();
}
// A GPS notice or a change in the visible mobile viewport can resize the map without a window resize.
if(window.ResizeObserver){
 const observer=new ResizeObserver(()=>map?.invalidateSize({debounceMoveend:true}));
 observer.observe($('map'));
}
function addBasemap(view){
 let removeRegional=addRegionalBasemap(view);
 if(!window.UmmaMaps.basemap)return removeRegional;
 const pane=view.createPane('trackingVector');
 pane.style.zIndex='250';
 pane.style.pointerEvents='none';
 pane.style.visibility='hidden';
 const removeVector=window.UmmaMaps.basemap(view,$('map'),undefined,{
  blueWater:true,pane:'trackingVector',localLibraries:true,
  onReady(){
   pane.style.visibility='visible';
   removeRegional?.();removeRegional=null;
   $('mapNotice').hidden=true;
  },
  onUnavailable(){
   pane.style.visibility='hidden';
   removeRegional??=addRegionalBasemap(view);
  }
 });
 return ()=>{removeVector();removeRegional?.();};
}
function styleRegionalMap(layer,library){
 layer.backgroundColor='#f5f3ec';
 for(const rule of layer.paintRules){
  const symbol=rule.symbolizer;
  if(symbol instanceof library.PolygonSymbolizer){
   if(rule.dataLayer==='water')symbol.fill.str='#91bdef';
   if(rule.dataLayer==='buildings'){
    symbol.fill.str='#d9d3c5';
    symbol.stroke.str='#c5bcaa';
    symbol.width.value=.65;
    symbol.doStroke=true;
   }
  }
  if(rule.dataLayer!=='roads'||!(symbol instanceof library.LineSymbolizer))continue;
  if(['major_road','highway'].some(kind=>rule.filter?.(17,{props:{kind}})))
   symbol.color.str='#ffdc8c';
 }
 if(!layer.labelRules)return;
 layer.labelRules.push({
  dataLayer:'pois',minzoom:16,
  filter:(_zoom,feature)=>['school','kindergarten','hospital','library','museum','theatre','place_of_worship'].includes(feature.props.kind),
  symbolizer:new library.CenteredTextSymbolizer({
   labelProps:['name:vi','name'],font:'italic 12px system-ui',fill:'#434038',stroke:'#fffdf6',width:2
  })
 });
}
function addRegionalBasemap(view){
 const library=window.protomapsL;
 if(!library?.leafletLayer)return addRasterBasemap(view);

 const coverage=L.latLngBounds([[12.12,109.10],[12.39,109.30]]);
 let archive,local,raster,timer,localFailed=false,disposed=false;

 function useRaster(){
  clearTimeout(timer);
  local?.remove();local=null;
  raster??=addRasterBasemap(view);
 }
 function update(){
  if(disposed)return;
  if(localFailed||!coverage.contains(view.getBounds())){
   useRaster();
   return;
  }
  if(local)return;
  raster?.();raster=null;
  $('mapNotice').hidden=true;
  archive??=new library.PmtilesSource(mapArchive.href,false).p;
  const currentArchive=archive;
  const source={
   async getZxy(z,x,y,signal){
    try{return await currentArchive.getZxy(z,x,y,signal);}
    catch(error){
     if(error.name!=='AbortError'&&local===layer){
      localFailed=true;
      archive=null;
      useRaster();
     }
     throw error;
    }
   }
  };
  const layer=library.leafletLayer({
   url:source,flavor:'light',lang:'vi',bounds:coverage,noWrap:true,maxZoom:19,zIndex:2,
   devicePixelRatio:Math.min(window.devicePixelRatio||1,2)
  });
  styleRegionalMap(layer,library);
  local=layer;
  layer.on('loading',()=>{
   if(local!==layer)return;
   clearTimeout(timer);
   timer=setTimeout(()=>{
    if(local===layer)raster??=addRasterBasemap(view);
   },6500);
  });
  layer.on('load',()=>{
   if(local!==layer)return;
   clearTimeout(timer);
   raster?.();raster=null;
   $('mapNotice').hidden=true;
  });
  layer.addTo(view);
 }
 function reconnect(){
  localFailed=false;
  update();
 }
 view.on('moveend',update);
 window.addEventListener('online',reconnect);
 update();
 return ()=>{
  disposed=true;
  clearTimeout(timer);
  view.off('moveend',update);
  window.removeEventListener('online',reconnect);
  local?.remove();
  raster?.();
 };
}
function addRasterBasemap(view){
 const notice=$('mapNotice');
 const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{
  maxZoom:19,referrerPolicy:'origin',
  attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
 });
 let timeout,localLayer,pending=false,disposed=false,failed=false,tileError=false;
 async function showLocalStreets(){
  failed=true;
  if(localLayer||pending)return;
  pending=true;
  try{
   const lines=await window.UmmaNhaTrangRouter.streetLines();
   if(disposed||!failed)return;
   // Keep the local street layer behind both the image tiles and the live route.
   localLayer=L.polyline(lines,{
    renderer:L.canvas({pane:'tilePane'}),interactive:false,color:'#788e89',weight:1.5
   }).addTo(view);
   notice.hidden=true;
  }catch{
   if(!disposed&&failed){
    notice.textContent=t('Не удалось загрузить подложку карты.');
    notice.hidden=false;
   }
  }finally{pending=false;}
 }
 tiles.on('loading',()=>{
  tileError=false;
  clearTimeout(timeout);
  timeout=setTimeout(showLocalStreets,4000);
 });
 tiles.on('tileerror',()=>{tileError=true;});
 tiles.on('load',()=>{
  clearTimeout(timeout);
  if(tileError)void showLocalStreets();
  else{
   failed=false;
   notice.hidden=true;
  }
 });
 tiles.addTo(view);
 const retry=()=>{if(failed||tileError)tiles.redraw();};
 window.addEventListener('online',retry);
 return ()=>{
  disposed=true;
  clearTimeout(timeout);
  window.removeEventListener('online',retry);
  tiles.remove();
  localLayer?.remove();
 };
}
function hideMap(){
 removeBasemap?.();removeBasemap=null;
 if(map)map.remove();
 map=marker=destinationMarker=trail=lastFix=road=routeOrigin=null;
 $('mapNotice').hidden=true;
 routeRequest++;etaSeconds=null;
 $('map').hidden=true;
}
function drawPosition(d){
 if(isTerminal(d)){hideMap();return;}
 const age=Date.now()-Date.parse(d.updatedAt);
 const courier=(d.state==='picked_up'||(grabTracking&&['assigned','to_pickup','arrived','to_destination','at_destination','pickup_retry','handover_retry'].includes(d.state)))&&age>=-10000?point(d):null;
 const destination=point(d.destination);
 const fresh=courier&&d.positionFresh!==false&&age<60000&&!disconnected;
 if(courier&&!fresh){
  connectionKey=t('Последняя позиция курьера')+' · '+new Date(d.updatedAt).toLocaleTimeString(undefined,{hour:'2-digit',minute:'2-digit'});
 }else if(!courier&&d.state==='picked_up'){
  connectionKey=t('Ожидаем геолокацию курьера');
 }else{
  connectionKey='';
 }
 if(!window.L?.map||!window.UmmaMaps)throw Error('Map assets unavailable');
 $('map').hidden=false;
 const initial=destination||courier||mapFallback;
 if(!map){
  map=L.map($('map'),{zoomControl:false,fadeAnimation:false}).setView([initial.lat,initial.lng],destination||courier?16:13);
  map.attributionControl?.setPrefix(false).setPosition('bottomright');
  removeBasemap=addBasemap(map);
  requestAnimationFrame(()=>map?.invalidateSize());
 }
 if(destination&&!destinationMarker){
  destinationMarker=UmmaMaps.marker(map,destination);
  if(!courier)map.setView([destination.lat,destination.lng],16);
 }
 if(!courier)return;
 const fix=[courier.lat,courier.lng];
 if(!marker){
  marker=UmmaMaps.marker(map,courier,'courier');
  marker.setZIndexOffset(1000);
  trail=L.polyline([fix],{color:'#418780',weight:3,dashArray:'4 7'}).addTo(map);
  if(destination)map.fitBounds([fix,[destination.lat,destination.lng]],{padding:[36,36],maxZoom:16});
  else map.setView(fix,16);
 }else if(lastFix?.[0]!==fix[0]||lastFix?.[1]!==fix[1]){
  marker.setLatLng(fix);
  trail.setLatLngs([...trail.getLatLngs().slice(-119),fix]);
 }
 lastFix=fix;
 if(destination&&(!grabTracking||d.state==='picked_up'))updateRoad(courier,destination);
}
function updateRoad(courier,destination){
 if(!window.UmmaNhaTrangRouter)return;
 if(routeOrigin&&Math.hypot(courier.lat-routeOrigin.lat,courier.lng-routeOrigin.lng)<0.00045)return;
 routeOrigin=courier;
 const request=++routeRequest;
 void window.UmmaNhaTrangRouter.route(courier,destination).then(result=>{
  if(request!==routeRequest||!map)return;
  if(result){
   if(grabTracking&&Number.isFinite(result.seconds)){etaSeconds=result.seconds;labels();}
   const path=result.path.map(p=>[p.lat,p.lng]);
   if(road)road.setLatLngs(path);
   else{
    road=L.polyline(path,{color:'#007c80',weight:6}).addTo(map);
    map.fitBounds([...path,[courier.lat,courier.lng],[destination.lat,destination.lng]],{padding:[36,36],maxZoom:17});
   }
  }else{etaSeconds=null;if(road){road.remove();road=null;}}
 }).catch(()=>{
  if(request!==routeRequest||!map)return;
  routeOrigin=null;etaSeconds=null;
  road?.remove();road=null;
 });
}
function labels(){
 document.title='UMMA Delivery';
 const number=data?.number;
 $('orderNumber').hidden=number==null||!!statusKey;
 $('orderNumber').textContent=$('orderNumber').hidden?'':t('Заказ №{number}',{number});
 const state=data?.state;
 const label=['courier_assigned','picked_up',...terminal].includes(state)?names[state]:names[data?.orderStatus]||names[state];
 $('status').textContent=statusKey?t(statusKey):grabTracking&&data
  ?window.ummaGrabTracking.title(data.stage,I.locale()):label?t(label):'';
 const carrier=$('grabCarrierLink');
 if(carrier&&grabTracking){
  const link=window.ummaGrabTracking.trackingLink(data);
  carrier.hidden=!link||isTerminal(data);
  if(link)carrier.href=link;else carrier.removeAttribute('href');
  const lang=I.locale().toLowerCase().slice(0,2);
  carrier.textContent=({ru:'Карта перевозчика',vi:'Bản đồ đơn vị giao hàng'}[lang]||'Carrier map');
  const info=$('grabLiveInfo');
  if(info){
   const activeDelivery=data&&!isTerminal(data);
   const pickup=data?.timeline?.find(event=>event.stage==='picked_up');
   const elapsed=pickup&&Number.isFinite(Date.parse(pickup.at))?Math.max(0,Math.floor((Date.now()-Date.parse(pickup.at))/60000)):null;
   const labels={ru:['Координаты ещё не получены','В пути','мин','Оценка до прибытия'],vi:['Chưa nhận được vị trí','Đang giao','phút','Dự kiến còn'],en:['Waiting for courier location','In transit','min','Estimated time remaining']}[lang]||['Waiting for courier location','In transit','min','Estimated time remaining'];
   info.textContent=activeDelivery?[!point(data)?labels[0]:'',elapsed!==null?labels[1]+' · '+elapsed+' '+labels[2]:'',data.state==='picked_up'&&point(data)&&Date.now()-Date.parse(data.updatedAt)<60000&&etaSeconds!==null?labels[3]+' ≈ '+Math.max(1,Math.ceil(etaSeconds/60))+' '+labels[2]:''].filter(Boolean).join(' · '):'';
   info.hidden=!info.textContent;
  }
  const contact=$('grabContact');
  if(contact){
   const signature=JSON.stringify([grabKey,data?.stage,link,I.locale()]);
   if(contact.dataset.signature!==signature){
    contact.dataset.signature=signature;
    const button=data&&!isTerminal(data)?window.ummaGrabTracking.contactButton({...data,shareKey:grabKey},I.locale()):null;
    contact.replaceChildren(...(button?[button]:[]));contact.hidden=!button;
   }
  }
  window.ummaGrabTracking.renderDetails(data,I.locale());
 }
 const notice=[disconnected&&t('Нет связи'),connectionKey].filter(Boolean).join(' · ');
 $('connection').textContent=notice;
 $('connection').hidden=!notice;
 const backLabel=({ru:'К заказу',vi:'Về đơn hàng'}[I.locale().toLowerCase().slice(0,2)]||'Back to order');
 $('back').setAttribute('aria-label',backLabel);
 $('back').title=backLabel;
 $('back').href=orderReturnUrl(number);
}
window.addEventListener('umma-menu:languagechange',labels);
async function poll(){
 if(stopped||active)return;
 active=true;clearTimeout(timer);
 controller=new AbortController();
 const timeout=setTimeout(()=>controller.abort(),12000);
 try{
  const payload={action:'tracking'};
  if(uuid.test(orderId))payload.orderId=orderId;
  if(uuid.test(requestKey))payload.requestKey=requestKey;
  if(hex.test(token))payload.token=token;
  const endpoint=grabTracking?'cafe-grab-dispatch?tracking':'umma-guest-delivery';
  const response=await fetch(base+'/functions/v1/'+endpoint,{
   method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(grabTracking?{key:grabKey}:payload),
   cache:'no-store',signal:controller.signal
  });
  const next=await response.json();
  if(stopped)return;
  if([403,404].includes(response.status)&&['TRACKING_CREDENTIAL_INVALID','TRACKING_UNAVAILABLE'].includes(next.code)){
   // Do not show a dead tracking screen when the authorization has expired.
   closeTracking();return;
  }
  if(!response.ok||!next.ok)throw Error('Tracking API unavailable');
  disconnected=false;statusKey='';connectionKey='';
  if(grabTracking){
   next.state=next.stage;
   // Keep live carrier-provided coordinates visible in UMMA while offering
   // the official carrier map when available. Never invent a courier position.
  }
  if(next.state==='picked_up'&&data?.state==='picked_up'&&!point(next)&&point(data)&&!isTerminal(next)){
   Object.assign(next,{latitude:data.latitude,longitude:data.longitude,updatedAt:data.updatedAt,positionFresh:false});
  }
  data=next;
  if(isTerminal(next)&&!(grabTracking&&next.checkingPhotos)){stopped=true;stopRealtime();}
  else if(!document.hidden)startRealtime(next.channel);
  try{
   if(!grabTracking||point(next)||point(next.destination))drawPosition(next);
   else hideMap();
  }catch{hideMap();connectionKey=t('Не удалось загрузить карту');}
  window.ummaOrderInbox?.publish({...next,id:'delivery:'+next.number},t);labels();
  const state=next.orderStatus+':'+next.state;
  if(previous&&state!==previous&&document.hidden&&'Notification'in window&&Notification.permission==='granted'){
   try{new Notification('UMMA Delivery',{body:$('status').textContent});}catch{}
  }
  previous=state;
 }catch{
  if(!stopped){
   disconnected=true;
   if(data&&(!grabTracking||point(data)||point(data.destination)))try{drawPosition(data);}catch{}
   labels();
  }
 }finally{
  clearTimeout(timeout);active=false;
  if(!stopped)timer=setTimeout(poll,refreshQueued?0:grabTracking?5000:3000);
  refreshQueued=false;
 }
}
window.addEventListener('offline',()=>{
 if(stopped)return;
 disconnected=true;stopRealtime();controller?.abort();
 if(data&&(!grabTracking||point(data)||point(data.destination)))try{drawPosition(data);}catch{}
 labels();
});
window.addEventListener('online',()=>void poll());
document.addEventListener('visibilitychange',()=>{
 if(document.hidden)stopRealtime();
 else void poll();
});
window.addEventListener('pagehide',()=>{stopped=true;clearTimeout(timer);controller?.abort();stopRealtime();hideMap();});
window.addEventListener('pageshow',event=>{if(event.persisted){stopped=false;void poll();}});
if(grabTracking?hex.test(grabKey):hex.test(token)||(uuid.test(orderId)&&uuid.test(requestKey))){
 statusKey='Подключаем карту доставки…';labels();void poll();
}else{
 closeTracking();
}
})();

