/* Delivery uses the same cart, receipt and payment status as counter orders. */
(()=>{
'use strict';
const $=id=>document.getElementById(id),t=(key)=>window.ummaMenuI18n.t(key);
let cafe=null,map=null,marker=null,point=null,loading=null,opening=null,generation=0,mapGeneration=0,resizeObserver=null;
const notifyPoint=()=>window.dispatchEvent(new Event('umma-menu:delivery-point-change'));
let statusKey='Выберите точку доставки на карте.';
const choosePoint='Выберите точку доставки на карте.';
const mapUnavailable='Карта недоступна. Используйте геолокацию.';
const locateFailed='Не удалось определить местоположение. Выберите точку на карте.';
const isDelivery=()=>$('orderType').value==='delivery';
// HALAL UMMA uses live carrier availability instead of a fixed delivery polygon.
const carrierDelivery=()=>cafe?.name==='HALAL UMMA';
const phone=$('deliveryPhone');
let autoPhone='',phoneEdited=false;
function applyPhone(value){
 if(phone.setPhoneValue)phone.setPhoneValue(value);else phone.value=value;
 autoPhone=phone.value;
}
phone.addEventListener('input',()=>{phoneEdited=true;});
function syncPhone(){
 if(!isDelivery()||$('customerFields').disabled||phoneEdited||phone.value!==autoPhone)return;
 applyPhone(window.ummaMenuProfilePhone?.()||'');
}
window.addEventListener('umma-menu:profile-phone-change',syncPhone);
function resetPhone(){
 phoneEdited=false;
 applyPhone(isDelivery()?(window.ummaMenuProfilePhone?.()||''):'');
}
function text(key){statusKey=key;$('deliveryPointState').removeAttribute('data-i18n');$('deliveryPointState').textContent=t(key);}
window.addEventListener('umma-menu:languagechange',()=>text(statusKey));
// Photon receives only the explicitly selected point, without order or customer details.
let autoAddress='',addressVersion=0,addressTimer=null,addressController=null,resolvingAddress=false,exactAddress=false;
const details=$('deliveryDetails'),addressField=$('deliveryAddress');
const coordinateOnly='Уточните дом или ориентир для курьера.';
const locatingAddress='Определяем адрес…';
function destinationAddress(){
 if(!point||resolvingAddress||!autoAddress)return '';
 const extra=details.value.trim();
 if(!exactAddress&&extra.length<3)return '';
 return [autoAddress,extra].filter(Boolean).join(' · ');
}
function syncDetails(){details.required=isDelivery()&&!!point&&!resolvingAddress&&!exactAddress;details.setCustomValidity(details.required&&details.value.trim().length<3?t(coordinateOnly):'');}
details.addEventListener('input',syncDetails);
const addressCache=new Map();
function cancelAddress(){addressVersion++;clearTimeout(addressTimer);addressController?.abort();addressController=null;resolvingAddress=false;}
function fillAddress(p){
 cancelAddress();const field=addressField;
 const version=addressVersion,key=p.latitude.toFixed(6)+', '+p.longitude.toFixed(6);
 const write=(value,found)=>{if(version!==addressVersion||!isDelivery()||$('customerFields').disabled)return;resolvingAddress=false;exactAddress=found;autoAddress=value;field.value=value;syncDetails();text(found?'Точка доставки выбрана.':coordinateOnly);notifyPoint();};
 autoAddress=key;field.value=key;exactAddress=false;resolvingAddress=true;syncDetails();text(locatingAddress);
 if(addressCache.has(key)){write(addressCache.get(key),true);return;}
 addressTimer=setTimeout(async()=>{
  const controller=new AbortController();addressController=controller;const timeout=setTimeout(()=>controller.abort(),8000);
  try{
   const url=new URL('https://photon.komoot.io/reverse');url.search=new URLSearchParams({lat:String(p.latitude),lon:String(p.longitude),limit:'1',lang:'en',radius:'0.1'});
   const response=await fetch(url.href,{signal:controller.signal,credentials:'omit',referrerPolicy:'no-referrer'});if(!response.ok)throw Error();
   const data=await response.json(),a=data.features?.[0]?.properties;if(!a)return;
   const street=[a.housenumber,a.street].filter(Boolean).join(' ');
   // A city-only result is too broad to replace the exact delivery coordinates.
   if(!street&&(!a.name||['city','town','village','suburb','country','state'].includes(a.osm_value)))return;
   const address=[...new Set([street||a.name,a.district,a.city||a.town||a.village,a.state,a.country].filter(v=>typeof v==='string'&&v.trim()))].join(', ').slice(0,165);
   if(address.length<8)return;
   if(addressCache.size>=64)addressCache.delete(addressCache.keys().next().value);
   addressCache.set(key,address);write(address,true);
  }catch{/* Keep the exact coordinates and require a delivery landmark. */}finally{if(version===addressVersion&&resolvingAddress)write(key,false);clearTimeout(timeout);if(addressController===controller)addressController=null;}
 },450);
}
function select(p,resolveAddress=true){
 if(!Number.isFinite(p.lat)||!Number.isFinite(p.lng)||Math.abs(p.lat)>90||Math.abs(p.lng)>180||(!carrierDelivery()&&!window.ummaDeliveryZone?.contains(cafe?.delivery_zone,[p.lat,p.lng]))){cancelAddress();addressField.value=autoAddress='';exactAddress=false;details.value='';point=null;syncDetails();if(marker){marker.remove();marker=null;}text('Адрес вне зоны доставки.');notifyPoint();return;}
 const next={latitude:Number(p.lat.toFixed(6)),longitude:Number(p.lng.toFixed(6))};
 if(point&&(point.latitude!==next.latitude||point.longitude!==next.longitude))details.value='';
 point=next;
 if(map&&window.L){if(marker)marker.setLatLng([p.lat,p.lng]);else marker=L.marker([p.lat,p.lng]).addTo(map);}
 if(resolveAddress)fillAddress(point);
 else if(!resolvingAddress)text(exactAddress?'Точка доставки выбрана.':coordinateOnly);
 notifyPoint();
}
function leaflet(){
 if(window.L)return Promise.resolve();
 if(loading)return loading;
 if(!document.getElementById('publicDeliveryMapCSS')){
  const css=document.createElement('link');
  css.id='publicDeliveryMapCSS';css.rel='stylesheet';css.href='https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
  css.integrity='sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
  css.crossOrigin='anonymous';
  document.head.append(css);
 }
 loading=new Promise((resolve,reject)=>{
  const script=document.createElement('script');
  const fail=()=>{clearTimeout(timer);script.remove();reject(Error('Leaflet unavailable'));};
  const timer=setTimeout(fail,10000);
  script.src='https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
  script.integrity='sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
  script.crossOrigin='anonymous';
  script.onload=()=>{clearTimeout(timer);window.L?resolve():fail();};
  script.onerror=fail;
  document.head.append(script);
 }).catch(error=>{loading=null;throw error;});
 return loading;
}
function fitVisibleMap(scroll=false){
 const canvas=$('deliveryMap'),scroller=canvas.closest('.checkout-form-scroll');
 if(!map||!scroller||!$('checkout')?.open||!canvas.clientHeight)return;
 map.invalidateSize({pan:false});

}
function releaseMap(){
 mapGeneration++;
 resizeObserver?.disconnect();resizeObserver=null;
 map?.remove?.();map=null;marker=null;$('deliveryMap').hidden=true;
}
function openMap(){
 if(!isDelivery())return;
 const canvas=$('deliveryMap'),button=$('deliveryMapOpen');
 if(map){canvas.hidden=false;requestAnimationFrame(()=>fitVisibleMap(true));return;}
 if(opening)return opening;
 if(!cafe||(!carrierDelivery()&&!cafe.delivery_zone)){button.hidden=false;if(statusKey===choosePoint)text(mapUnavailable);return;}
 button.hidden=true;
 const version=mapGeneration;
 opening=(async()=>{
  try{
   await leaflet();
   if(!isDelivery()||version!==mapGeneration||$('checkout')?.dataset.stage!=='checkout')return;
   canvas.hidden=false;
   map=L.map(canvas,{scrollWheelZoom:false}).setView([Number(cafe.latitude),Number(cafe.longitude)],15);
   map.attributionControl?.setPrefix(false);
   window.UmmaMaps.basemap(map,canvas,key=>{if(key==='Карта загружается с ошибками. Попробуйте позже.'&&statusKey===choosePoint)text(mapUnavailable);},{blueWater:true});
   if(!carrierDelivery()&&cafe.delivery_zone)L.polygon(cafe.delivery_zone,{color:'#087b80',weight:2,fill:false,interactive:false}).addTo(map);
   map.on('click',e=>{generation++;select(e.latlng);});
   if(point){select({lat:point.latitude,lng:point.longitude},false);if(point)map.setView([point.latitude,point.longitude],17);}
   else if(statusKey===mapUnavailable)text(choosePoint);
   if(typeof ResizeObserver==='function'){resizeObserver=new ResizeObserver(()=>fitVisibleMap());resizeObserver.observe(canvas);}
   requestAnimationFrame(()=>requestAnimationFrame(()=>fitVisibleMap(true)));
  }catch{
   resizeObserver?.disconnect();resizeObserver=null;map?.remove?.();map=null;marker=null;canvas.hidden=true;button.hidden=false;
   if(statusKey===choosePoint)text(mapUnavailable);
  }finally{opening=null;if(version!==mapGeneration&&isDelivery()&&!map&&$('checkout')?.open&&$('checkout').dataset.stage==='checkout')void openMap();}
 })();
 return opening;
}
function showLocatedPoint(){
 const checkout=$('checkout');
 if(!map||!checkout?.open||checkout.dataset.stage!=='checkout')return;
 map.invalidateSize({pan:false});
 map.setView([point.latitude,point.longitude],17,{animate:false});
}
$('deliveryMapOpen').onclick=openMap;
$('deliveryLocate').onclick=()=>{
 const version=++generation;
 if(!navigator.geolocation){text(locateFailed);return;}
 text('Определяем местоположение…');
 openMap();
 navigator.geolocation.getCurrentPosition(p=>{
  if(version!==generation||!isDelivery()||$('customerFields').disabled)return;
  if(!cafe||(!carrierDelivery()&&!cafe.delivery_zone)){text(locateFailed);return;}
  select({lat:p.coords.latitude,lng:p.coords.longitude});
  if(!point)return;
  const reveal=()=>{
   if(version===generation&&isDelivery()&&!$('customerFields').disabled)showLocatedPoint();
  };
  if(map)reveal();
  else openMap()?.then(reveal);
 },()=>{if(version===generation)text(locateFailed);},{enableHighAccuracy:true,timeout:12000,maximumAge:0});
};
function mode(){
 generation++;if(!isDelivery())cancelAddress();const delivery=isDelivery();
 $('deliveryFields').hidden=!delivery;
 for(const id of ['deliveryAddress','deliveryDetails','deliveryPhone']){$(id).disabled=!delivery;}
 phone.required=delivery;syncDetails();
 $('tableNumber').closest('label').hidden=true;
 if(!delivery)releaseMap();
 if(delivery){
  syncPhone();
  if(point&&!exactAddress&&!resolvingAddress)fillAddress(point);else text(point?(resolvingAddress?locatingAddress:'Точка доставки выбрана.'):choosePoint);
  openMap();
 }
}
$('orderType').onchange=mode;mode();
window.ummaPublicDelivery={
 loadMapLibrary:leaflet,releaseMap,
 revealMap(){
  if(!isDelivery())return;
  const canvas=$('deliveryMap');const reveal=()=>{if(isDelivery()&&$('checkout')?.open&&$('checkout').dataset.stage==='checkout'){requestAnimationFrame(()=>fitVisibleMap(true));}};
  const openingMap=openMap();if(openingMap)openingMap.then(reveal);else requestAnimationFrame(reveal);
 },
 setCafe(value){cafe=value;if(value)openMap();},
 point:()=>point?{...point}:null,destinationAddress,
 fields(){if($('orderType').value!=='delivery')return {};if(!point)throw Error(t('Выберите точку доставки на карте.'));const address=destinationAddress();if(!address){syncDetails();details.reportValidity();throw Error(t(resolvingAddress?locatingAddress:coordinateOnly));}return {orderType:'delivery',address,phone:phone.deliveryPhone?.() ?? phone.value.trim(),...point};},
 resetPhone,
 restorePhone(value){applyPhone(value);phoneEdited=Boolean(value);},
 reset(){cancelAddress();autoAddress=addressField.value=details.value='';exactAddress=false;resetPhone();point=null;generation++;if(marker){marker.remove();marker=null;}mode();text('Выберите точку доставки на карте.');notifyPoint();},
};
})();
