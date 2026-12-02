/* Daily ingredient receipts reuse the purchasing ledger and stock balances. */
(()=>{'use strict';const $=id=>document.getElementById(id),panel=$('webIngredients');if(!panel)return;const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),money=n=>new Intl.NumberFormat('vi',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(Number(n)||0),units={kg:'кг',l:'л',pcs:'шт.'};let busy=false,pending=null,locations=[],initialized=false,stock=null,listedLocation='',loadVersion=0,kitchenOnly=false;const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());const storage=()=> 'umma:ingredient-pending:'+window.ummaStaffAuth.actorId();
function message(s){$('ingredientNotice').textContent=s;}
function controls(){$('ingredientFields').disabled=busy||!!pending;$('ingredientLocation').disabled=busy||!!pending;$('ingredientDate').disabled=busy||!!pending;$('ingredientSave').disabled=busy;$('ingredientSave').textContent=pending?'Повторить сохранение закупки':'Сохранить закупку и поставить на приход';}
async function api(action,payload={}){const response=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-web',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,initData:window.ummaStaffAuth.credential(),locationId:$('ingredientLocation').value,date:$('ingredientDate').value,...payload}),cache:'no-store',signal:AbortSignal.timeout(20000)});const data=await response.json();if(!response.ok||!data.ok){const e=Error(data.error||'Нет связи с кафе');e.status=response.status;throw e;}return data;}
function line(value={}){const box=document.createElement('article');box.className='ingredient-line';box.innerHTML='<label class="ingredient-name">Ингредиент<input data-ingredient="name" list="ingredientNames" maxlength="100" required placeholder="Например, баранина" value="'+esc(value.name||'')+'"></label><label>Количество<input data-ingredient="quantity" type="number" min="0.001" max="1000000" step="0.001" inputmode="decimal" required value="'+esc(value.quantity??'')+'"></label><label>Единица<select data-ingredient="unit">'+Object.entries(units).map(([unit,name])=>'<option value="'+unit+'"'+(value.unit===unit?' selected':'')+'>'+name+'</option>').join('')+'</select></label><label>Цена за единицу, VND<input data-ingredient="unitCostVnd" type="number" min="0" max="1000000000" step="1" inputmode="numeric" required value="'+esc(value.unitCostVnd??'')+'"></label><button type="button" data-ingredient-remove>Убрать строку</button>';$('ingredientLines').append(box);total();}
function values(){return [...$('ingredientLines').children].map(box=>Object.fromEntries([...box.querySelectorAll('[data-ingredient]')].map(input=>[input.dataset.ingredient,['quantity','unitCostVnd'].includes(input.dataset.ingredient)?Number(input.value):input.value.trim()])));}
function total(){$('ingredientTotal').textContent='Стоимость закупки: '+money(values().reduce((n,x)=>n+Math.round(x.quantity*x.unitCostVnd),0));}
const displayUnits={...units,g:'г',ml:'мл'};
const normalize=value=>String(value??'').toLowerCase().replace(/ё/g,'е').trim();

function renderStock(){
 if(!stock)return;
 const query=normalize($('ingredientSearch').value);
 const terms=query.split(/\s+/);
 const matches=stock.filter(item=>{
  const name=normalize(item.name);
  return terms.every(term=>name.includes(term));
 });
 $('ingredientStockStatus').textContent=matches.length?'Позиций: '+matches.length:query?'Товары не найдены.':'На складе пока нет товаров.';
 $('ingredientStock').innerHTML=matches.map(item=>{
  const unit=esc(displayUnits[item.unit]||item.unit);
  const quantity=Number(item.quantity).toLocaleString('ru',{maximumFractionDigits:6});
  const hasPurchasePrice=item.lastPurchaseCostVnd!=null;
  const hasAverageCost=Number(item.averageCostVnd)>0;
  const priceLabel=hasPurchasePrice||!hasAverageCost?'Закупочная цена':'Средняя закупочная цена';
  const price=hasPurchasePrice||hasAverageCost?money(item.lastPurchaseCostVnd??item.averageCostVnd)+' / '+unit:'Нет цены';
  return '<article class="ingredient-ledger-card"><strong>'+esc(item.name)+'</strong>'+
   '<dl class="ingredient-figures"><div><dt>Остаток</dt><dd>'+quantity+' '+unit+'</dd></div>'+
   '<div><dt>'+priceLabel+'</dt><dd>'+price+'</dd></div></dl></article>';
 }).join('');
}

function render(data){
 stock=data.stock;
 $('ingredientNames').innerHTML=stock.filter(item=>
  (!item.itemType||item.itemType==='raw_material')&&Object.hasOwn(units,item.unit)
 ).map(item=>'<option value="'+esc(item.name)+'">'+esc(units[item.unit])+'</option>').join('');
 renderStock();
 $('ingredientDayTotal').textContent=$('ingredientDate').value+' · Закуплено на '+money(data.dayTotalVnd);
 $('ingredientHistory').innerHTML=data.purchases.map(d=>'<article class="ingredient-ledger-card"><strong>'+money(d.totalVnd)+'</strong>'+(d.note?'<p>Поставщик: '+esc(d.note)+'</p>':'')+'<ul>'+d.items.map(x=>'<li>'+esc(x.name)+' · '+Number(x.quantity).toLocaleString('ru')+' '+esc(displayUnits[x.unit]||x.unit)+' × '+money(x.unitCostVnd)+' = '+money(x.totalVnd)+'</li>').join('')+'</ul></article>').join('')||'<p>За выбранную дату закупок нет.</p>';
}

async function load(){
 const point=$('ingredientLocation').value,day=$('ingredientDate').value;
 if(busy||!point||!day)return;
 const version=++loadVersion;
 if(point!==listedLocation){
  listedLocation=point;
  stock=null;
  $('ingredientStock').replaceChildren();
  $('ingredientNames').replaceChildren();
  $('ingredientHistory').replaceChildren();
  $('ingredientDayTotal').textContent='';
  $('ingredientStockStatus').textContent='Загружаем склад…';
 }
 $('ingredientRefresh').disabled=true;
 try{
  const data=await api('ingredientList');
  if(version===loadVersion)render(data);
 }catch(e){
  if(version===loadVersion)$('ingredientStockStatus').textContent='Не удалось обновить склад. '+e.message;
 }finally{
  if(version===loadVersion)$('ingredientRefresh').disabled=false;
 }
}
$('ingredientAdd').onclick=()=>{if($('ingredientLines').children.length<50)line();};$('ingredientLines').oninput=total;$('ingredientLines').onclick=e=>{const button=e.target.closest('[data-ingredient-remove]');if(button&&$('ingredientLines').children.length>1){button.closest('.ingredient-line').remove();total();}};
$('ingredientForm').onsubmit=async e=>{e.preventDefault();if(busy)return;busy=true;try{if(!pending){pending={requestKey:crypto.randomUUID(),locationId:$('ingredientLocation').value,date:$('ingredientDate').value,supplier:$('ingredientSupplier').value.trim(),items:values()};try{localStorage.setItem(storage(),JSON.stringify(pending));}catch{pending=null;throw Error('Не удалось сохранить запрос на устройстве. Закупка не отправлена.');}}controls();message('Сохраняем закупку…');const receipt=await api('ingredientReceive',pending);localStorage.removeItem(storage());pending=null;$('ingredientLines').replaceChildren();line();$('ingredientSupplier').value='';message('Закупка сохранена: '+money(receipt.subtotalVnd)+'. Ингредиенты поставлены на приход.');}catch(err){if(err.status>=400&&err.status<500){try{localStorage.removeItem(storage());}catch{}pending=null;}message(err.message+(pending?' Повторите сохранение — закупка не продублируется.':''));}finally{busy=false;controls();void load();}};
$('ingredientRefresh').onclick=load;
$('ingredientLocation').onchange=load;
$('ingredientDate').onchange=load;
$('ingredientSearch').oninput=renderStock;
$('ingredientLines').onchange=event=>{
 if(event.target.dataset.ingredient!=='name'||!stock)return;
 const name=event.target.value.trim().toLowerCase();
 const matches=stock.filter(item=>
  item.name.toLowerCase()===name&&(!item.itemType||item.itemType==='raw_material')&&Object.hasOwn(units,item.unit)
 );
 if(matches.length===1){
  const [item]=matches;
  event.target.value=item.name;
  event.target.closest('.ingredient-line').querySelector('[data-ingredient="unit"]').value=item.unit;
 }
};

const legacy=$('ingredientRecovery');
document.addEventListener('umma:ingredient-stock-configure',event=>{
 locations=event.detail.locations;
 kitchenOnly=event.detail.kitchenOnly;
});
function openLegacy(locationId){
 let saved;
 try{saved=localStorage.getItem(storage());}catch{}
 if(legacy){
  legacy.hidden=!locationId&&!kitchenOnly&&!saved;
  if(legacy.hidden)return;
  $('ingredientLegacyTitle').textContent=locationId||kitchenOnly?'Остатки и закупки ингредиентов':'Незавершённая закупка';
 }
 const location=$('ingredientLocation');
 if(initialized){
  if(locationId&&!pending)location.value=locationId;
  void load();
  return;
 }
 initialized=true;
 location.innerHTML=locations.map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join('');
 $('ingredientLocationLabel').hidden=locations.length===1||Boolean(locationId);
 if(locations.some(l=>l.id==='e22788bd-4734-4b3a-911e-ba103d52617a'))location.value='e22788bd-4734-4b3a-911e-ba103d52617a';
 if(locationId)location.value=locationId;
 const date=$('ingredientDate');
 date.value=date.max=today();
 try{pending=JSON.parse(saved||'null');}catch{}
 if(pending){
  $('ingredientPurchases').open=true;
  if(locations.some(l=>l.id===pending.locationId)){
   location.value=pending.locationId;
   date.value=pending.date;
   $('ingredientSupplier').value=pending.supplier;
   pending.items.forEach(line);
   message('Есть неподтверждённая закупка. Повторите сохранение — приход не продублируется.');
  }else{
   message('Для незавершённой закупки больше нет доступа к кафе. Обратитесь к владельцу.');
   $('ingredientSave').disabled=true;
   void load();
   return;
  }
 }else line();
 controls();
 void load();
}
document.addEventListener('umma:staff-tab',event=>{
 if(event.detail==='stock'&&!initialized)openLegacy();
});
document.addEventListener('umma:warehouse-ingredients',event=>{
 const {locationId,visible}=event.detail;
 if(visible)openLegacy(locationId);
 else if(legacy&&!pending)legacy.hidden=true;
});
setInterval(()=>{if(initialized&&!panel.hidden&&!legacy?.hidden&&!document.hidden&&!panel.contains(document.activeElement)&&!pending)void load();},10000);
})();
