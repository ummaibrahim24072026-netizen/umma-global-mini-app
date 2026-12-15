/* Green Express manual price requests. No courier booking or payment occurs here. */
(()=>{
'use strict';
const endpoint='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-green-quote';
const launchUrl='https://vn.greensm.com/3eCA/8li1xfm7';
// Official dedicated Express booking portal; login may be required. No undocumented URL parameters.
const expressWebUrl='https://booking.greensm.com/login';
const root=document.getElementById('counterGreenQuoteRequests');
if(!root)return;
const list=root.querySelector('[data-green-requests]'),status=root.querySelector('[data-green-quote-desk-status]'),reload=root.querySelector('[data-green-quote-refresh]'),count=root.querySelector('[data-green-quote-count]');
const money=n=>Number(n).toLocaleString('ru-RU')+' ₫';
const customerFee=n=>Math.ceil(n*115/100000)*1000;
const rows=new Map();let credential='',busy=false,nextPoll=0;
const auth=()=>window.ummaStaffAuth?.credential?.()||'';
function node(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
function clear(){rows.clear();list.replaceChildren();count.textContent='';}
async function call(action,values={},token=auth()){
 const response=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,...values,initData:token}),signal:AbortSignal.timeout(15000)});
 const result=await response.json();
 if(!response.ok||!result.ok)throw Error(result.code||'GREEN_SERVICE_UNAVAILABLE');
 return result;
}
function copy(value,field){
 try{
  if(!navigator.clipboard?.writeText)throw Error('clipboard');
  void navigator.clipboard.writeText(value).then(()=>{status.textContent='Адрес скопирован. Вставьте его в Green Express.';},()=>{field.focus();field.select();status.textContent='Выделен текст для ручного копирования.';});
 }catch{field.focus();field.select();status.textContent='Выделен текст для ручного копирования.';}
}
function addressField(label,value){
 const wrap=node('label',undefined,'field');wrap.append(node('span',label));const input=node('input');input.readOnly=true;input.value=String(value||'');wrap.append(input);return {wrap,input};
}
function button(label,action){const b=node('button',label,'kitchen-action');b.type='button';b.onclick=action;return b;}
function grabPreview(q){
 const details=node('details');details.style.cssText='padding:8px;border:1px solid #cde9e9;border-radius:8px;';
 details.append(node('summary','Grab Express · предварительный расчёт'));
 const form=node('form');form.style.cssText='display:grid;gap:8px;padding:8px 0;';
 const fields={};
 for(const [key,label,initial,max,step] of [['weight','Вес с упаковкой, кг',1,20,'0.1'],['length','Длина, см',20,60,'1'],['width','Ширина, см',15,60,'1'],['height','Высота, см',10,60,'1']]){
  const wrap=node('label',undefined,'field'),input=node('input');input.type='number';input.min=step;input.max=String(max);input.step=step;input.value=String(initial);input.required=true;fields[key]=input;wrap.append(node('span',label),input);form.append(wrap);
 }
 const submit=node('button','Получить тариф Grab Express','kitchen-action');submit.type='submit';
 const output=node('p','Укажите реальные размеры заказа. Расчёт не вызывает курьера.');output.setAttribute('role','status');
 const business=node('a','Проверить полную стоимость в Allingo','kitchen-action');business.href='https://business.allingo.vn';business.target='_blank';business.rel='noopener noreferrer';
 form.append(submit,output,business);
 form.onsubmit=async e=>{
  e.preventDefault();const token=auth();if(!token||token!==credential||submit.disabled)return;
  submit.disabled=true;output.textContent='Запрашиваем рабочий тариф Grab…';
  try{
   const pkg=Object.fromEntries(Object.entries(fields).map(([key,input])=>[key,Number(input.value)]));
   const response=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-grab-quote',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'staffGrabQuote',requestKey:q.request_key,initData:token,...pkg}),signal:AbortSignal.timeout(24000)});
   const data=await response.json();
   if(auth()!==token||!details.isConnected)return;
   if(!response.ok||!data.ok)throw Error(data.code||'GRAB_QUOTE_UNAVAILABLE');
   output.textContent='Grab Express: '+money(data.quote.priceVnd)+' · С наценкой 15% и округлением вверх: '+money(data.quote.illustrativeFeeVnd)+'. Предварительно, без подтверждения всех сборов. Проверьте итоговую стоимость и допустимость готовой еды в Allingo. Цена не отправлена клиенту.';
  }catch(error){if(auth()===token&&details.isConnected)output.textContent=error.message==='GRAB_EXPRESS_UNAVAILABLE'?'Grab Express не вернул доступный тариф.':error.message==='LOCATION_NOT_CONFIGURED'?'Проверьте координаты кафе.':'Не удалось получить тариф Grab. Проверьте Allingo или используйте ручной расчёт.';}
  finally{submit.disabled=false;}
 };
 details.append(form);return details;
}
function makeCard(q){
 const card=node('article',undefined,'counter-card');card.style.cssText='display:grid;gap:8px;padding:12px;margin:8px 0;';
 const title=node('strong','Запрос Green Express · '+String(q.request_key).slice(0,8));
 const pickup=addressField('Откуда забрать',q.pickup_address),destination=addressField('Куда доставить',q.address),coords=addressField('Координаты',q.latitude+', '+q.longitude);
 const open=node('a','Скопировать адрес и открыть Green','kitchen-action');open.href=launchUrl;open.target='_blank';open.rel='noopener noreferrer';open.onclick=()=>copy(destination.input.value,destination.input);
 const express=node('a','Открыть Green Express в браузере','kitchen-action');express.href=expressWebUrl;express.target='_blank';express.rel='noopener noreferrer';express.onclick=()=>copy(coords.input.value,coords.input);
 const form=node('form');form.style.cssText='display:grid;gap:8px;';
 const label=node('label',undefined,'field');label.append(node('span','Фактический тариф Green (₫)'));const amount=node('input');amount.type='number';amount.inputMode='numeric';amount.min='1';amount.max='1000000';amount.step='1';amount.required=true;amount.placeholder='Введите цену из Express';label.append(amount);
 const preview=node('p','Цена клиенту: —');const save=node('button','Подтвердить тариф клиенту','primary');save.type='submit';save.disabled=true;
 function valid(){return Number.isInteger(Number(amount.value))&&Number(amount.value)>=1&&Number(amount.value)<=1000000;}
 amount.oninput=()=>{const n=Number(amount.value);save.disabled=!valid();preview.textContent=valid()?'Доставка клиенту (+15%, округление вверх): '+money(customerFee(n)):'Цена клиенту: —';};
 form.onsubmit=async e=>{
  e.preventDefault();if(save.disabled||!valid()||!auth()||auth()!==credential)return;
  save.disabled=true;amount.disabled=true;
  try{const result=await call('staffConfirm',{requestKey:q.request_key,greenCostVnd:Number(amount.value)},credential);
   if(auth()!==credential)return;
   rows.delete(q.request_key);card.remove();count.textContent=String(rows.size);
   status.textContent='Тариф подтверждён: '+money(result.deliveryFeeVnd)+' для клиента. Клиент может перейти к оплате.';
   nextPoll=0;void refresh();
  }catch(error){status.textContent=error.message==='GREEN_QUOTE_EXPIRED'?'Запрос устарел. Клиент должен запросить новый тариф.':error.message==='GREEN_QUOTE_ALREADY_CONFIRMED'?'Этот тариф уже подтверждён.':'Не удалось подтвердить тариф. Обновите список и повторите.';amount.disabled=false;save.disabled=!valid();}
 };
 form.append(label,preview,save);
 card.append(title,grabPreview(q),pickup.wrap,button('Копировать адрес кафе',()=>copy(pickup.input.value,pickup.input)),destination.wrap,coords.wrap,button('Копировать координаты',()=>copy(coords.input.value,coords.input)),express,node('small','Веб-кабинет Express может потребовать вход. Координаты скопированы при нажатии; вставьте их вручную. Проверьте адрес кафе. На этапе расчёта не вызывайте курьера.'),open,node('small','В приложении выберите Express и вставьте адрес клиента.'),form);
 return card;
}
async function refresh(force=false){
 const token=auth();
 if(token!==credential){credential=token;clear();status.textContent='';}
 if(!token||document.hidden||!root.getClientRects().length||busy||(!force&&Date.now()<nextPoll))return;
 busy=true;reload.disabled=true;nextPoll=Date.now()+5000;
 try{
  const result=await call('staffList',{},token);
  if(token!==auth()||token!==credential)return;
  const requests=Array.isArray(result.requests)?result.requests:[];
  const keys=new Set(requests.map(q=>q.request_key));
  for(const [id,el]of rows){if(!keys.has(id)){el.remove();rows.delete(id);}}
  for(const q of requests)if(!rows.has(q.request_key)){const el=makeCard(q);rows.set(q.request_key,el);list.append(el);}
  count.textContent=String(requests.length);
  if(!requests.length&&!status.textContent)status.textContent='Нет новых запросов на расчёт доставки.';
  if(requests.length&&status.textContent==='Нет новых запросов на расчёт доставки.')status.textContent='';
 }catch(e){if(token===credential){clear();status.textContent='Не удалось загрузить запросы Green. Обновите список.';nextPoll=Date.now()+12000;}}
 finally{busy=false;reload.disabled=false;}
}
reload.onclick=()=>void refresh(true);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refresh(true);});
document.addEventListener('umma:fulfillment-realtime',()=>void refresh());
setInterval(()=>void refresh(),3000);
void refresh();
})();