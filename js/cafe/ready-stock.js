/* Kitchen counts and server-scheduled batches. */
(()=>{'use strict';const $=id=>document.getElementById(id),panel=$('readyStockPanel');if(!panel)return;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));let me=null,rows=[],busy=false,loading=null,pending=null,current='',view='ready',stockVisible=null;const drafts=new Map(),planDrafts=new Map(),quickDrafts=new Map(),productionDrafts=new Map();
const key=()=> 'umma:ready-stock-pending:'+window.ummaStaffAuth.actorId()+':'+$('readyStockLocation').value;
const parts=value=>Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(value)).map(p=>[p.type,p.value]));
function localTime(value){if(!value)return '';const p=parts(value);return p.year+'-'+p.month+'-'+p.day+'T'+p.hour+':'+p.minute;}
function planned(p){if(!p.plannedQuantity)return 'Партия ещё не запланирована';const t=parts(p.plannedReadyAt);return 'Готовится: '+p.plannedQuantity+' · '+t.day+'.'+t.month+' к '+t.hour+':'+t.minute+(p.plannedReserved?' · В предзаказах: '+p.plannedReserved:'')+(Date.parse(p.plannedReadyAt)<Date.now()?' · сервер обновляет наличие':'');}
function notice(s){$('readyStockNotice').textContent=s;}
async function api(action,extra={}){const r=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-web',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,initData:window.ummaStaffAuth.credential(),locationId:$('readyStockLocation').value,...extra}),cache:'no-store',signal:AbortSignal.timeout(18000)});const d=await r.json();if(!r.ok||!d.ok){const e=Error(d.error||'Нет связи с кафе');e.status=r.status;throw e;}return d;}
const counterOpen=$('counterStockOpen'),counterDialog=$('counterStockDialog'),counterClose=$('counterStockClose');
const visibility=$('readyStockVisibility'),visibilityToggle=$('readyStockVisibilityToggle');
const panelHome=panel.parentNode,panelNext=panel.nextSibling;
const stockLocation=$('readyStockLocation'),posLocation=$('posLocation'),modeSelect=$('readyStockMode');
let previousLocation='',stockLoadFailed=false;
const stockEditFocused=()=>panel.querySelector('[data-quick-qty]:focus,[data-production-qty]:focus,[data-stock-qty]:focus,[data-plan-qty]:focus,[data-plan-at]:focus');
const owner=()=>me?.user.role==='super_admin';
const counterAccess=location=>owner()||(me?.assignments||[]).some(a=>
 a.location_id===location&&a.can_accept_payments&&['cashier','manager','kitchen'].includes(a.staff_role));
function renderVisibility(){
 visibility.hidden=stockVisible===null;
 $('readyStockVisibilityStatus').textContent=stockVisible
  ?'Клиенты видят доступное количество в меню.'
  :'Показ наличия в меню выключен. Перед включением проверьте фактические остатки.';
 visibilityToggle.hidden=!owner()||counterDialog.open;
 visibilityToggle.textContent=stockVisible?'Выключить наличие в меню':'Включить наличие в меню';
}
visibilityToggle.onclick=async()=>{
 if(!owner()||busy||pending||stockVisible===null)return;
 const enabled=!stockVisible;
 busy=true;loading=null;controls();
 try{
  const d=await api('stockVisibility',{enabled});
  stockVisible=d.stockVisible;
  renderVisibility();
  notice('');
  document.dispatchEvent(new Event('umma:stock-changed'));
 }catch(error){notice(error.message);}
 finally{busy=false;controls();void load();}
};
function selectLocation(location){
 stockLocation.value=location;
 loading=null;
 rows=[];stockVisible=null;stockLoadFailed=false;drafts.clear();planDrafts.clear();quickDrafts.clear();productionDrafts.clear();pending=null;
 if(location){
  try{pending=JSON.parse(localStorage.getItem(key())||'null');}catch{}
 }
 notice(pending?'Есть неподтверждённое сохранение. Нажмите «Повторить сохранение».':'');
 render();
}
function syncCounterButton(){
 counterOpen.hidden=!posLocation.value||!counterAccess(posLocation.value);
}
posLocation.addEventListener('change',syncCounterButton);
counterOpen.onclick=()=>{
 if(busy||counterOpen.hidden||!counterAccess(posLocation.value))return;
 previousLocation=stockLocation.value;
 counterDialog.append(panel);
 counterDialog.showModal();
 panel.hidden=false;
 $('readyStockTitle').textContent='Управление меню';
 view='ready';
 modeSelect.value='add';
 $('readyStockSearch').value='';
 selectLocation(posLocation.value);
 if(window.matchMedia?.('(pointer: fine)').matches)$('readyStockSearch').focus();
 void load();
};
counterClose.onclick=()=>counterDialog.close();
counterDialog.addEventListener('close',()=>{
 panel.hidden=current!=='portions'||panel.dataset.allowed!=='true';
 panelHome.insertBefore(panel,panelNext);
 $('readyStockTitle').textContent='Управление меню';
 modeSelect.value='set';
 $('readyStockSearch').value='';
 selectLocation(previousLocation);
 if(!panel.hidden)void load();
});
counterDialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
const pricesButton=$('menuPricesOpen'),pricesDialog=$('menuPricesDialog');
const priceProduct=$('menuPricesProduct'),priceValue=$('menuPricesValue');
const priceNotice=$('menuPricesNotice'),priceSave=$('menuPricesSave'),priceClose=$('menuPricesClose');
let menuPrices=[],priceBusy=false;
const selectedPrice=()=>menuPrices.find(product=>product.id===priceProduct.value);
function priceControls(){
 priceProduct.disabled=priceValue.disabled=priceSave.disabled=priceBusy||!selectedPrice();
}
priceProduct.onchange=()=>{
 priceValue.value=selectedPrice()?.price_vnd??'';
 priceNotice.textContent='';
};
pricesButton.onclick=async()=>{
 if(priceBusy||me?.user.role!=='super_admin')return;
 priceBusy=true;
 menuPrices=[];
 priceProduct.replaceChildren();
 priceValue.value='';
 priceNotice.textContent='Загружаем цены…';
 priceControls();
 pricesDialog.showModal();
 try{
  const {products}=await api('menuPrices');
  menuPrices=products;
  priceProduct.replaceChildren(...products.map(product=>new Option(product.name_ru,product.id)));
  priceValue.value=selectedPrice()?.price_vnd??'';
  priceNotice.textContent=products.length?'':'В меню нет блюд с установленной ценой.';
 }catch(error){priceNotice.textContent=error.message;}
 finally{priceBusy=false;priceControls();}
};
priceClose.onclick=()=>pricesDialog.close();
$('menuPricesForm').onsubmit=async event=>{
 event.preventDefault();
 const product=selectedPrice(),priceVnd=priceValue.valueAsNumber;
 if(priceBusy||!product||!priceValue.reportValidity())return;
 if(priceVnd===product.price_vnd){priceNotice.textContent='Эта цена уже установлена.';return;}
 priceBusy=true;
 priceControls();
 priceNotice.textContent='Сохраняем цену…';
 try{
  const {product:saved}=await api('menuPriceSave',{productId:product.id,priceVnd,previousPriceVnd:product.price_vnd});
  product.price_vnd=saved.price_vnd;
  priceValue.value=saved.price_vnd;
  priceNotice.textContent='Цена сохранена.';
 }catch(error){priceNotice.textContent=error.message;}
 finally{priceBusy=false;priceControls();}
};
function productImage(p){
 const product=p.sku==='UMMA-CAFE-SHURPA-HALF'&&!p.image_url?{...p,sku:'UMMA-CAFE-SHURPA'}:p;
 const photo=window.ummaCafeProductPhoto?.(product)||'';
 return '<span class="stock-photo" aria-hidden="true"><span class="stock-photo-fallback">Нет фото</span>'+(photo?'<img src="'+esc(photo)+'" alt="" width="64" height="64" loading="lazy" decoding="async">':'')+'</span>';
}
$('readyStockProducts').addEventListener('error',event=>{if(event.target.matches?.('.stock-photo img'))event.target.remove();},true);
function render(){panel.dataset.stockCurrentView=view;
const counter=counterDialog.open;
counterClose.hidden=!counter;
stockLocation.closest('label').hidden=counter||stockLocation.options.length===1;
pricesButton.hidden=counter||!owner();
panel.querySelector('.ready-stock-views').hidden=counter;
renderVisibility();
const search=$('readyStockSearch').value.trim().toLocaleLowerCase(),mode=modeSelect.value;
$('readyStockSummary').textContent=($('readyStockLocation').selectedOptions[0]?.textContent||'')+' · Доступно позиций: '+rows.filter(p=>p.confirmed&&p.state==='ready'&&p.saleEnabled!==false&&Number(p.available)>0).length+' из '+rows.length;
$('readyStockModeLabel').hidden=counter||view==='plan';$('readyStockViewHint').textContent=view==='plan'?'Укажите число порций и время готовности по Нячангу. Если партия готова раньше, нажмите «Партия готова».':mode==='set'?'Введите фактический остаток, включая порции в резерве.':'Добавьте количество только новой готовой партии. Партии из плана принимайте кнопкой «Партия готова».';
panel.querySelectorAll('[data-stock-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.stockView===view)));
$('readyStockProducts').innerHTML=rows.filter(p=>p.name.toLocaleLowerCase().includes(search)).map(p=>{
 const piecesPerPortion=view==='ready'?p.piecesPerPortion:null;
 const displayQty=value=>piecesPerPortion?Math.floor(Number(value||0)*piecesPerPortion):value;
 const name=piecesPerPortion?p.name.replace(/ \(4 шт\.\)$/, ''):p.name;
 const unit=piecesPerPortion?' шт.':'';
 if(view==='ready'&&p.quickEditable){
  const quantity=displayQty(p.quantity||0),reserved=displayQty(p.reserved||0);
  const value=quickDrafts.get(p.id)?.value??quantity;
  const active=p.saleEnabled===true;
  const status=active?(p.confirmed&&p.state==='ready'&&Number(p.available)>0?'Можно заказать':'Включено · нет готовых порций'):'Снято с продажи';
  return '<article class="ready-stock-row quick-menu-row" data-sale-status="'+(!active?'hidden':status==='Можно заказать'?'available':'empty')+'" data-quick-row="'+esc(p.id)+'"><div class="quick-menu-head"><div class="stock-product">'+productImage(p)+'<div class="stock-product-copy"><strong>'+esc(name)+'</strong><small class="quick-menu-status">'+esc(status)+'</small><small class="quick-menu-meta">Доступно: <b>'+esc(displayQty(p.available))+unit+'</b> · Резерв: '+esc(reserved)+unit+'</small></div></div><button type="button" role="switch" aria-checked="'+active+'" aria-label="Продажа: '+esc(name)+'" class="quick-menu-switch" data-quick-toggle="'+esc(p.id)+'"><span aria-hidden="true"></span><b>'+ (active?'Вкл':'Выкл')+'</b></button></div>'+
  '<div class="quick-menu-count"><div><small>Готово всего'+unit+'</small><div class="quick-menu-stepper"><button type="button" data-quick-step="-1" aria-label="Уменьшить: '+esc(name)+'">−</button><input type="number" inputmode="'+(piecesPerPortion?'numeric':'decimal')+'" min="'+reserved+'" max="99999" step="'+(piecesPerPortion?'1':'0.001')+'" aria-label="Готовый остаток: '+esc(name)+'" data-quick-qty="'+esc(p.id)+'" value="'+esc(value)+'"><button type="button" data-quick-step="1" aria-label="Увеличить: '+esc(name)+'">+</button></div></div><button type="button" class="quick-menu-save" data-quick-set="'+esc(p.id)+'">Сохранить</button></div>'+

  '<div class="counter-legacy-entry"><label>Новая партия'+(piecesPerPortion?' (шт.)':' (порц.)')+'<input type="number" inputmode="numeric" min="1" max="99999" step="1" data-production-qty="'+esc(p.id)+'" aria-label="Новая партия: '+esc(name)+'" placeholder="0" value="'+esc(productionDrafts.get(p.id)??'')+'"></label><button type="button" class="quick-menu-save" data-production-add="'+esc(p.id)+'">Добавить партию</button></div>'+
  (p.plannedQuantity?'<small>'+esc(planned(p))+'</small>':'')+
  (!counter?'<button type="button" class="quick-menu-plan" data-plan-open="'+esc(p.id)+'">Запланировать партию</button>':'')+'</article>';
 }
 const summary='<div class="stock-product">'+productImage(p)+'<div class="stock-product-copy"><strong>'+esc(name)+'</strong> <small data-assortment-wait-count="'+esc(p.id)+'" hidden></small><p>Доступно: <b>'+displayQty(p.available)+unit+'</b> · В заказах: '+displayQty(p.reserved)+unit+'</p><small>'+(!p.confirmed?'Наличие ещё не принято':p.state==='paused'?'Продажа приостановлена':p.state==='preparing'?'Недоступно до приёма готовой партии':Number(p.available)>0?'Можно заказать':'Закончилось')+'</small>'+(p.plannedQuantity?'<p class="ready-plan-summary">'+esc(planned(p))+'</p>':'')+'</div></div>';
 if(view==='ready'){
  const label=piecesPerPortion?(mode==='set'?'Готово всего, шт.':'Добавить, шт.'):(mode==='set'?'Готово всего':'Новых порций');
  const decimal=mode==='set'&&!piecesPerPortion;
  const field='<label>'+label+'<input type="number" min="'+(mode==='set'?displayQty(p.reserved):1)+'" max="99999" step="'+(decimal?'0.001':'1')+'" inputmode="'+(decimal?'decimal':'numeric')+'" data-stock-qty="'+esc(p.id)+'" aria-label="Количество: '+esc(name)+unit+'" placeholder="'+(mode==='set'?displayQty(p.quantity??0):0)+'" value="'+esc(drafts.get(p.id)??'')+'"></label>';
  if(counter)return '<article class="ready-stock-row counter-legacy-stock" data-legacy-row="'+esc(p.id)+'">'+summary+'<div class="counter-legacy-entry">'+field+'<button type="button" class="quick-menu-save" data-legacy-add="'+esc(p.id)+'">Добавить</button></div></article>';
  return '<article class="ready-stock-row">'+summary+field+'<div class="ready-stock-actions"><button type="button" data-plan-open="'+esc(p.id)+'">Запланировать</button><button type="button" data-stock-state="'+(p.state==='paused'?'resume':'paused')+'" data-stock-id="'+esc(p.id)+'">'+(p.state==='paused'?'Возобновить':'Пауза')+'</button></div></article>';
 }
 const draft=planDrafts.get(p.id),qty=draft?.quantity??(p.plannedQuantity||''),at=draft?.readyAt??localTime(p.plannedReadyAt);
 return '<article class="ready-stock-row ready-plan-row" data-plan-row="'+esc(p.id)+'">'+summary+'<div class="ready-plan-fields"><label>Количество партии<input type="number" min="1" max="99999" step="1" inputmode="numeric" data-plan-qty="'+esc(p.id)+'" aria-label="Количество партии: '+esc(p.name)+'" value="'+esc(qty)+'" placeholder="10"></label><label>Будет готово — время Нячанга<input type="datetime-local" step="60" data-plan-at="'+esc(p.id)+'" aria-label="Время готовности: '+esc(p.name)+'" value="'+esc(at)+'"></label></div><div class="ready-stock-actions">'+(p.plannedQuantity?'<button class="ready-plan-finish" type="button" data-plan-action="finish" data-stock-id="'+esc(p.id)+'">Партия готова · принять</button><button type="button" data-plan-action="cancel" data-stock-id="'+esc(p.id)+'">Отменить план</button>':'<small>Остатки обновятся к указанному времени.</small>')+'</div></article>';
}).join('');if(!$('readyStockProducts').children.length)$('readyStockProducts').innerHTML='<p class="stock-empty">'+(search?'По запросу ничего не найдено.':loading?'Загружаем меню…':'Нет позиций для отображения.')+'</p>';const otherRows=!!$('readyStockProducts').querySelector('[data-stock-qty]');$('readyStockModeLabel').hidden=counter||view==='plan'||!otherRows;if(view==='ready')$('readyStockViewHint').textContent='«Добавить партию» — выпуск кухни. + / − и «Сохранить» — пересчёт общего остатка.';controls();document.dispatchEvent(new Event('umma:stock-rendered'));}
function controls(){
 const counter=counterDialog.open,locked=busy||!!pending;
 panel.querySelectorAll('input,select,button').forEach(n=>n.disabled=busy||!!pending&&n.id!=='readyStockSave');
 counterClose.disabled=busy;
 const footer=panel.querySelector('.ready-stock-submit'),submit=$('readyStockSave'),refresh=$('readyStockRefresh');
 footer.hidden=!pending&&(counter||(view==='ready'&&!panel.querySelector('[data-stock-qty]')));
 submit.disabled=busy||!pending&&!rows.length;
 submit.textContent=pending?'Повторить сохранение':view==='plan'?'Сохранить план':modeSelect.value==='set'?'Сохранить ревизию':'Добавить готовую партию';
 refresh.hidden=counter&&(!stockLoadFailed||!!pending);refresh.textContent=counter?'Повторить загрузку':'Обновить наличие';
 for(const row of panel.querySelectorAll('[data-quick-row]')){
  const p=rows.find(x=>x.id===row.dataset.quickRow),draft=quickDrafts.get(row.dataset.quickRow),dirty=!!draft;
  const saveButton=row.querySelector('[data-quick-set]');
  saveButton.disabled=locked||!dirty;
  const input=row.querySelector('[data-production-qty]'),value=Number(input.value);
  row.querySelector('[data-production-add]').disabled=locked||dirty||!input.value.trim()||!Number.isInteger(value)||value<1||value>99999;
  for(const step of row.querySelectorAll('[data-quick-step]')){
   const quantity=Number(p?.quantity||0)*(p?.piecesPerPortion||1),reserved=Number(p?.reserved||0)*(p?.piecesPerPortion||1);
   step.disabled=locked||dirty||(Number(step.dataset.quickStep)<0&&quantity-1<reserved-0.000001)||(Number(step.dataset.quickStep)>0&&quantity+1>99999);
  }
  row.querySelector('[data-quick-toggle]').disabled=locked||dirty;
 }
 for(const row of panel.querySelectorAll('[data-legacy-row]')){
  const input=row.querySelector('[data-stock-qty]'),value=Number(input.value);
  row.querySelector('[data-legacy-add]').disabled=locked||!input.value.trim()||!Number.isInteger(value)||value<1||value>99999;
 }
}
async function load(force=false){
 if(!me||busy)return;
 const location=$('readyStockLocation').value;
 if(!location||loading?.location===location)return;
 const request={location};loading=request;if(!rows.length)render();
 try{
  const d=await api('stockList');
  if(loading!==request||location!==stockLocation.value||busy)return;
  if(!force&&rows.length&&stockEditFocused())return;
  const hadLoadError=stockLoadFailed;stockLoadFailed=false;if(hadLoadError)notice('');
  const nextRows=d.products||[],nextVisible=d.stockVisible??null;
  if(!force&&JSON.stringify(rows)===JSON.stringify(nextRows)&&stockVisible===nextVisible){controls();return;}
  rows=nextRows;stockVisible=nextVisible;render();
 }catch(e){if(loading===request){stockLoadFailed=true;notice('Не удалось обновить наличие. '+e.message);}}
 finally{if(loading===request){loading=null;if(!rows.length)render();else controls();}}
}
async function save(mode,items,endpoint='stockAdjust'){if(busy)return;busy=true;loading=null;let reloadConflict=false,retry=!!pending;try{if(!pending){if(!items.length)throw Error(view==='plan'?'Укажите количество и время хотя бы у одного блюда.':'Укажите количество хотя бы у одного блюда.');pending={requestKey:crypto.randomUUID(),mode,items,endpoint};try{localStorage.setItem(key(),JSON.stringify(pending));}catch{pending=null;throw Error('Не удалось сохранить запрос на устройстве. Ничего не изменено.');}}
controls();notice('Сохраняем…');const {endpoint:action='stockAdjust',...payload}=pending;const d=await api(action,payload);localStorage.removeItem(key());pending=null;rows=d.products||[];drafts.clear();planDrafts.clear();productionDrafts.clear();render();notice(stockVisible===false?'Количество сохранено. Показ наличия в меню выключен.':action==='stockPlan'?(mode==='finish'?'Партия принята. Готовые порции доступны клиентам.':mode==='cancel'?'План отменён. Готовые остатки сохранены.':'План сохранён. Клиенты могут оформить предзаказ на указанное время.'):mode==='add'?'Партия добавлена. Выпуск учтён в отчёте кухни.':'Наличие сохранено. Меню клиента и касса обновятся автоматически.');document.dispatchEvent(new CustomEvent('umma:stock-changed'));}
catch(e){if(/^План уже|^Партия уже/.test(e.message)){for(const item of pending?.items||[])planDrafts.delete(item.productId);reloadConflict=true;}if(e.status>=400&&e.status<500){try{localStorage.removeItem(key());}catch{}pending=null;}notice(e.message+(pending?' Повторите сохранение — партия не добавится дважды.':''));}finally{busy=false;controls();if(reloadConflict||retry&&!pending)void load();}}
async function quickSave(p,details,base=p){
 if(busy||pending||!p?.quickEditable)return;
 busy=true;loading=null;controls();notice('Сохраняем…');
 try{
  const response=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-assortment',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'setSale',locationId:stockLocation.value,initData:window.ummaStaffAuth.credential(),details:{quick:true,productId:p.id,revision:base.saleRevision,expectedQuantity:Number(base.quantity||0),expectedReserved:Number(base.reserved||0),expectedConfirmed:base.confirmed===true,...details}}),cache:'no-store',signal:AbortSignal.timeout(18000)});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error(data.code==='ASSORTMENT_CONFLICT'?'Остаток или настройки изменились. Проверьте актуальное значение.':data.code==='ASSORTMENT_ACCESS'?'Нет прав на изменение этой позиции.':'Не удалось сохранить. Обновите данные и проверьте остаток.');
  rows=data.products||[];quickDrafts.delete(p.id);render();notice('Сохранено. Меню и касса обновляются.');document.dispatchEvent(new Event('umma:stock-changed'));
 }catch(error){quickDrafts.delete(p.id);render();notice(error.message);}
 finally{busy=false;controls();void load();}
}
function quickQuantity(p,value,base=p){
 const string=String(value).trim(),quantity=Number(string),factor=p.piecesPerPortion||1,reserved=Number(p.reserved||0)*factor;
 if(!string||!Number.isFinite(quantity)||quantity<reserved||quantity>99999||(p.piecesPerPortion&&!Number.isInteger(quantity))||Math.abs(quantity*1000-Math.round(quantity*1000))>0.00001){notice('Введите корректное количество, не меньше резерва: '+reserved+'.');return;}
 void quickSave(p,{quantity},base);
}
function collectPlan(id){const p=rows.find(p=>p.id===id),element=panel.querySelector('[data-plan-row="'+id+'"]'),previous=planDrafts.get(id);const quantity=element?element.querySelector('[data-plan-qty]').value:previous?.quantity,readyAt=element?element.querySelector('[data-plan-at]').value:previous?.readyAt;return {productId:id,quantity:Number(quantity),readyAt:readyAt?readyAt+':00+07:00':'',revision:previous?previous.revision:p.planRevision||null};}
function productionAdd(input){
 const p=rows.find(x=>x.id===input?.dataset.productionQty),quantity=Number(input?.value);
 if(!p||busy||pending||quickDrafts.has(p.id)||!input.value.trim()||!Number.isInteger(quantity)||quantity<1||quantity>99999){notice('Введите количество новой партии.');return;}
 void save('add',[{productId:p.id,quantity,...(p.piecesPerPortion?{quantityUnit:'piece'}:{})}]);
}
function legacyAdd(input){const p=rows.find(x=>x.id===input?.dataset.stockQty),quantity=Number(input?.value);if(!p||p.quickEditable||busy||pending||!input.value.trim()||!Number.isInteger(quantity)||quantity<1||quantity>99999){notice('Введите количество новых порций.');return;}void save('add',[{productId:p.id,quantity,...(p.piecesPerPortion?{quantityUnit:'piece'}:{})}]);}
$('readyStockForm').onsubmit=e=>{e.preventDefault();if(pending){void save(pending.mode,pending.items,pending.endpoint);return;}const quickInput=document.activeElement;if(quickInput?.dataset.productionQty){productionAdd(quickInput);return;}if(quickInput?.dataset.quickQty){const p=rows.find(row=>row.id===quickInput.dataset.quickQty),draft=quickDrafts.get(p?.id);if(p&&draft)quickQuantity(p,quickInput.value,draft.base);return;}if(counterDialog.open){if(quickInput?.dataset.stockQty)legacyAdd(quickInput);return;}if(view==='plan'){const items=[];for(const p of rows){const el=panel.querySelector('[data-plan-row="'+p.id+'"]');if(!el&&!planDrafts.has(p.id))continue;const qty=el?el.querySelector('[data-plan-qty]').value:planDrafts.get(p.id).quantity,at=el?el.querySelector('[data-plan-at]').value:planDrafts.get(p.id).readyAt;if(!qty&&!at)continue;if(!planDrafts.has(p.id)&&Number(qty)===(p.plannedQuantity||0)&&at===localTime(p.plannedReadyAt))continue;if(!qty||!at){notice('Укажите количество и дату/время у выбранного блюда.');return;}items.push(collectPlan(p.id));}void save('plan',items,'stockPlan');return;}
panel.querySelectorAll('[data-stock-qty]').forEach(n=>drafts.set(n.dataset.stockQty,n.value));const items=[...drafts].filter(([id,value])=>value!=='').map(([productId,value])=>{
 const product=rows.find(row=>row.id===productId);
 return {productId,quantity:Number(value),...(product?.piecesPerPortion?{quantityUnit:'piece'}:{})};
});void save($('readyStockMode').value,items);};
$('readyStockProducts').oninput=e=>{const el=e.target;if(el.dataset.productionQty)productionDrafts.set(el.dataset.productionQty,el.value);if(el.dataset.stockQty)drafts.set(el.dataset.stockQty,el.value);if(el.dataset.quickQty){const p=rows.find(row=>row.id===el.dataset.quickQty);if(p){const original=p.piecesPerPortion?Math.floor(Number(p.quantity||0)*p.piecesPerPortion):Number(p.quantity||0);if(el.value.trim()&&Number(el.value)===original)quickDrafts.delete(p.id);else quickDrafts.set(p.id,{value:el.value,base:quickDrafts.get(p.id)?.base||{...p}});}}const id=el.dataset.planQty||el.dataset.planAt;if(id){const p=rows.find(p=>p.id===id),box=el.closest('[data-plan-row]');planDrafts.set(id,{quantity:box.querySelector('[data-plan-qty]').value,readyAt:box.querySelector('[data-plan-at]').value,revision:planDrafts.has(id)?planDrafts.get(id).revision:p.planRevision||null});}controls();};
$('readyStockProducts').onclick=e=>{const add=e.target.closest('[data-production-add]');if(add){productionAdd(add.closest('[data-quick-row]').querySelector('[data-production-qty]'));return;}const legacy=e.target.closest('[data-legacy-add]');if(legacy){legacyAdd(legacy.closest('[data-legacy-row]').querySelector('[data-stock-qty]'));return;}const quick=e.target.closest('[data-quick-toggle],[data-quick-step],[data-quick-set]');if(quick){
 const id=quick.closest('[data-quick-row]')?.dataset.quickRow,p=rows.find(row=>row.id===id);if(!p||busy||pending||quick.disabled)return;
 if(quick.hasAttribute('data-quick-toggle')){void quickSave(p,{enabled:!p.saleEnabled});return;}
 if(quick.hasAttribute('data-quick-step')){const current=Number(p.quantity||0)*(p.piecesPerPortion||1),next=Math.round((current+Number(quick.dataset.quickStep))*1000)/1000;quickQuantity(p,next);return;}
 const draft=quickDrafts.get(id);quickQuantity(p,quick.closest('[data-quick-row]').querySelector('[data-quick-qty]').value,draft?.base||p);return;
 }const open=e.target.closest('[data-plan-open]');if(open){view='plan';render();panel.querySelector('[data-plan-qty="'+open.dataset.planOpen+'"]').focus();return;}const b=e.target.closest('[data-plan-action]');if(b){const p=rows.find(p=>p.id===b.dataset.stockId),item=collectPlan(p.id);void save(b.dataset.planAction,[{productId:p.id,revision:item.revision,...(b.dataset.planAction==='finish'?{quantity:item.quantity}:{})}],'stockPlan');return;}const state=e.target.closest('[data-stock-state]');if(state)void save(state.dataset.stockState,[{productId:state.dataset.stockId}]);};
panel.querySelectorAll('[data-stock-view]').forEach(b=>b.onclick=()=>{view=b.dataset.stockView;render();});$('readyStockSearch').oninput=render;modeSelect.onchange=()=>{drafts.clear();render();};$('readyStockRefresh').onclick=()=>void load(true);
stockLocation.onchange=()=>{
 if(busy)return;
 try{localStorage.setItem('umma:ready-stock-location:'+window.ummaStaffAuth.actorId(),stockLocation.value);}catch{}
 selectLocation(stockLocation.value);
 void load();
};
document.addEventListener('umma:staff-ready',event=>{
 me=event.detail;
 const locations=(me.locations||[]).filter(l=>owner()||(me.assignments||[]).some(a=>
  a.location_id===l.id&&(['kitchen','manager'].includes(a.staff_role)||a.staff_role==='cashier'&&a.can_accept_payments)));
 stockLocation.replaceChildren(...locations.map(l=>new Option(l.name,l.id)));
 let saved='';
 try{saved=localStorage.getItem('umma:ready-stock-location:'+window.ummaStaffAuth.actorId())||'';}catch{}
 const location=locations.find(l=>l.id===saved)||locations.find(l=>l.id==='e22788bd-4734-4b3a-911e-ba103d52617a')||locations[0];
 selectLocation(location?.id||'');
 panel.dataset.allowed=String(!!location&&(owner()||(me.assignments||[]).some(a=>
  ['kitchen','manager'].includes(a.staff_role)&&locations.some(l=>l.id===a.location_id))));
 syncCounterButton();
 if(location&&current==='portions')void load();
});
document.addEventListener('umma:staff-tab',event=>{
 current=event.detail;
 if(counterDialog.open&&current!=='pos')counterDialog.close();
 panel.hidden=!counterDialog.open&&(current!=='portions'||panel.dataset.allowed!=='true');
 if(!panel.hidden)void load();
});
window.addEventListener('online',()=>{if(!panel.hidden&&!pending)void load();});
setInterval(()=>{if(!panel.hidden&&!document.hidden&&!stockEditFocused()&&!pending)void load();},5000);
})();
