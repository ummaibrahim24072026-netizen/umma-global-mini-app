/* POS and account control for the standalone web staff app. Server prices are authoritative. */
(()=>{'use strict';const $=id=>document.getElementById(id),base='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/',auth=window.ummaStaffAuth;
const money=v=>new Intl.NumberFormat('vi-VN',{style:'currency',currency:'VND',maximumFractionDigits:0}).format(Number(v)||0),esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let catalog=null,catalogLocation='',catalogStockPaused=false,me=null,products=[],inventory=[],stockControl=false,cart=new Map(),busy=false,installPrompt=null,currentTab='';
const requested=new URLSearchParams(location.search).get('work');
const invite=new URLSearchParams(location.hash.slice(1)).get('invite');
if(requested==='stock'){
 document.title='UMMA · Склад';
 $('loginTitle').textContent='Вход на склад';
 $('loginHint').textContent='Закупки и остатки ингредиентов кафе.';
}
if(invite){$('webExistingLogin').hidden=false;$('loginTitle').textContent='Создайте веб-доступ';$('loginHint').textContent='Укажите email или придумайте логин и пароль. После этого входите на кухню, в кассу или доставку напрямую из браузера.';$('webLoginSubmit').textContent='Создать доступ';$('webPassword').autocomplete='new-password';}
function notice(s){$('webNotice').textContent=s;}
async function api(action,extra={},endpoint='cafe-web'){const response=await fetch(base+endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action,initData:auth.credential(),...extra}),cache:'no-store',signal:AbortSignal.timeout(20000)});const data=await response.json();if(!response.ok||!data.ok){const e=Error(data.error||'Нет связи с кафе');e.status=response.status;throw e;}return data;}
const screenKey=()=> 'umma:pos-screen:'+auth.actorId()+':'+$('posLocation').value;
function screen(){try{return JSON.parse(localStorage.getItem(screenKey())||'null');}catch{return null;}}
function showPair(value){
 const link=$('screenPairLink'),qr=$('screenPairQr');
 $('screenLayout').value=value?.layout||'auto';
 $('screenLanguageSetting').value=value?.language||'ru';
 $('counterDisplayOpen').textContent=value?'Табло клиента':'Подключить табло';
 $('screenPair').hidden=Boolean(value);
 $('screenUnpair').hidden=!value;
 $('screenPairInstructions').hidden=!value;
 link.hidden=!value;
 link.removeAttribute('href');
 qr.replaceChildren();
 $('screenPairState').textContent='';
 delete $('screenPairState').dataset.syncError;
 $('screenLanguageError').textContent='';
 if(!value)return;
 const url=new URL('payment-screen.html',location.href);
 url.hash=new URLSearchParams({screen:value.token});
 link.href=url.href;
 drawQr(qr,url.href);
}
function drawQr(root,payload){const qr=qrcode(0,'M');qr.addData(payload);qr.make();root.innerHTML=qr.createSvgTag({cellSize:5,margin:20,scalable:true});}
let screenTimer,screenRevision=0;
const publishedScreens=new Map();
function screenSnapshot(){
 if(currentTab!=='pos')return null;
 const received=Number($('posCash').value);
 const cashReceived=counterView==='payment'&&!switchingPayment&&paymentMethod()==='cash'&&
  $('posCash').value!==''&&Number.isSafeInteger(received)&&received>=0&&received<=2147483647?received:null;
 if(payOrder&&(counterView==='payment'||!cart.size))return {
  orderId:payOrder.id,cashReceived:payOrder.paymentStatus==='pending'?cashReceived:null,
 };
 if(cart.size)return {
  lines:[...cart.values()].map(({product,quantity})=>({
   name:String(product.name_ru||product.name_en||product.name_vi||'Блюдо').slice(0,160),
   name_ru:String(product.name_ru||'').slice(0,160),name_en:String(product.name_en||'').slice(0,160),name_vi:String(product.name_vi||'').slice(0,160),
   quantity,unitPrice:Number(product.price_vnd),
   sku:product.sku,image_url:product.image_url,
  })),
  method:counterView==='payment'?selectedMethod:null,cashReceived,
 };
 return null;
}
async function publishScreen(client,snapshot,force=false){
 const previous=publishedScreens.get(client.id);
 const key=JSON.stringify(snapshot);
 if(!force&&(previous===key||(!snapshot&&previous===undefined)))return;
 publishedScreens.set(client.id,key);
 screenRevision=Math.max(Date.now()*1000,screenRevision+1);
 const request=snapshot?.orderId?{action:'screenSelect',body:snapshot}:{action:'screenDraft',body:snapshot||{lines:[],method:null}};
 try{
  await api(request.action,{screenId:client.id,revision:screenRevision,...request.body});
  if(screen()?.id===client.id&&$('screenPairState').dataset.syncError){
   delete $('screenPairState').dataset.syncError;
   $('screenPairState').textContent='';
  }
 }catch(error){
  if(publishedScreens.get(client.id)===key)publishedScreens.delete(client.id);
  throw error;
 }
}
function syncCustomerScreen(clear=false){
 clearTimeout(screenTimer);
 const client=screen();
 if(!client)return;
 screenTimer=setTimeout(()=>{
  if(screen()?.id!==client.id||currentTab!=='pos')return;
  const snapshot=screenSnapshot();
  void publishScreen(client,snapshot,clear&&!snapshot).catch(()=>{
   if(screen()?.id!==client.id)return;
   $('screenPairState').dataset.syncError='true';
   $('screenPairState').textContent='Не удалось обновить клиентский экран. Повторим после восстановления связи.';
  });
 },100);
}
async function displayOrder(orderId){
 const client=screen();
 if(!client)throw Error('Подключите клиентский планшет.');
 const snapshot=screenSnapshot();
 await publishScreen(client,snapshot?.orderId===orderId?snapshot:{orderId},true);
}
async function loadAvailability(){
 const id=$('posLocation').value;
 if(!id){catalog=null;catalogLocation='';return;}
 const r=await fetch(base+'cafe-guest-order?catalog=1&location='+encodeURIComponent(id),{cache:'no-store',signal:AbortSignal.timeout(12000)}),d=await r.json();
 if(!r.ok||!d.ok||!Array.isArray(d.products))throw Error('Не удалось обновить наличие и план готовки');
 if(id!==$('posLocation').value)return;
 catalog=new Map(d.products.map(p=>[p.id,p]));catalogLocation=id;
 catalogStockPaused=d.stockChecksPaused===true;
}
let assortmentByLocation={};
function available(){
 const id=$('posLocation').value;
 const paused=catalogLocation===id?catalogStockPaused:cafeLocations.find(l=>l.id===id)?.cafe_stock_checks_paused===true;
 const ready=!paused&&me?.locations?.find(l=>l.id===id)?.ready_stock_enabled===true;
 const managed=stockControl&&!paused;
 return products.flatMap(p=>{
  const i=inventory.find(i=>i.location_id===id&&i.product_id===p.id),row=catalogLocation===id?catalog?.get(p.id):null;
  if(row?.catalog_preview||row?.assortment?.selling===false)return [];
  const setting=assortmentByLocation[id]?.find(setting=>setting.id===p.id);
  if(setting?.hidden||setting?.selling===false||setting?.kind==='request_only')return [];
  const c=ready||paused||row?.eggUnitsPerPortion?row:null;
  if(p.sku==='UMMA-CAFE-FRIED-EGGS-EXTRA'&&!c?.variantOf)return [];
  if(p.sku?.startsWith('UMMA-COMBO-')&&!c?.comboComponents&&!c?.comboConfiguration)return [];
  if(c?.comboConfiguration&&window.ummaCafeCombo){
    const config=c.comboConfiguration;
    return {...p,...c,...window.ummaCafeCombo.quote(config,window.ummaCafeCombo.defaults(config))};
  }
  const quantity=ready?(!i?.ready_stock_confirmed||i.ready_stock_state!=='ready'||i.is_available===false?0:Math.max(0,Math.floor(Number(i.quantity)-Number(i.reserved_quantity||0)))):managed?(i?.is_available===false?0:Math.max(0,Number(i?.quantity||0)-Number(i?.reserved_quantity||0))):99;
  return {...p,price_vnd:!ready&&managed&&i?.price_vnd!=null?Number(i.price_vnd):Number(p.price_vnd),stockManaged:typeof c?.stockManaged==='boolean'?c.stockManaged:ready||managed,variantOf:c?.variantOf,eggUnitsPerPortion:c?.eggUnitsPerPortion,eggStockAvailable:c?.eggStockAvailable,available:c?Math.max(0,Number(c.available)||0):quantity,plannedQuantity:c?.plannedQuantity||0,plannedAvailable:Math.max(0,Number(c?.plannedAvailable)||0),plannedReadyAt:c?.plannedReadyAt,planRevision:c?.planRevision};
 });
}
function readyLimit(product, currentProducts){
 if(!product)return 0;
 if(!product.variantOf&&product.sku!=='UMMA-CAFE-FRIED-EGGS')return product.available;
 if(product.eggUnitsPerPortion){
  let freeEggs=product.eggStockAvailable;
  for(const [id,line] of cart){
   if(id!==product.id&&!line.product.preorderRevision){
    freeEggs-=(line.product.eggUnitsPerPortion||currentProducts.get(id)?.eggUnitsPerPortion||0)*line.quantity;
   }
  }
  return Math.min(product.available,Math.max(0,Math.floor(freeEggs/product.eggUnitsPerPortion)));
 }
 const baseId=product.variantOf||product.id;
 let otherPortions=0;
 for(const [id,line] of cart){
  if(id!==product.id&&!line.product.preorderRevision&&
     (line.product.variantOf||line.product.id)===baseId)otherPortions+=line.quantity;
 }
 return Math.min(product.available,(currentProducts.get(baseId)?.available||0)-otherPortions);
}
const hasPlannedBatch=p=>Boolean(p?.planRevision&&p.plannedQuantity>0&&Number.isFinite(Date.parse(p.plannedReadyAt)));
const plannedLineId=id=>id+':planned';
const batchTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
function stockLabel(p){
 const ready=p.stockManaged?'<small class="pos-stock-ready">В наличии: '+p.available+'</small>':'';
 const planned=hasPlannedBatch(p);
 const time=planned?batchTime.format(new Date(p.plannedReadyAt)):'';
 return '<div class="pos-stock-info">'+ready+(planned?'<small class="pos-stock-plan">Следующая партия: '+p.plannedAvailable+' · '+esc(time)+' · время Нячанга</small>':'')+'</div>';
}
const counterCategories=[
  {id:'combo',label:'Комбо',sku:/^COMBO-/},
  {id:'soups',label:'Супы',sku:/^(SHURPA|BORSCHT|UGRO|SOUP)(-|$)/},
  {id:'mains',label:'Горячее',sku:/^(PLOV|MANTI|DAMLAMA|CHICKEN-LEG|BUCKWHEAT|SPAGHETTI|STEWED-FLATBREAD)(-|$)/},
  {id:'grill',label:'Шашлык',sku:/^(GRILL(?:ED)?|SHASHLIK|KEBAB|LYULYA)(-|$)/},
  {id:'breakfast',label:'Завтраки',sku:/^(FRIED-EGGS|OMELET|OATMEAL|PANCAKES?)(-|$)/},
  {id:'salads',label:'Салаты',sku:/^(SALAD|CRUNCHY-SALAD|OLIVIER|VINAIGRETTE)(-|$)/},
  {id:'bakery',label:'Выпечка',sku:/^(FLATBREAD|KULCHA|SAMSA|CHEBUREK|CROISSANT|COOKIE|KHACHAPURI|CHEESE-KHACHAPURI)(-|$)/},
  {id:'desserts',label:'Десерты',sku:/^(BAKLAVA|DESSERT)(-|$)/},
  {id:'drinks',label:'Напитки',sku:/^(AYRAN|TURKISH-AYRAN|GREEN-TEA|BLACK-TEA|BLACKBERRY-COMPOTE|COMPOTE|WATER|COFFEE|JUICE)(-|$)/},
  {id:'sauces',label:'Соусы',sku:/^(ADJIKA|GARLIC-SAUCE|SAUCE)(-|$)/},
  {id:'other',label:'Другое'},
];
const categoryForCounterProduct=product=>{
  const sku=String(product.sku||'').toUpperCase().replace(/^UMMA-(CAFE-)?/,'');
  return counterCategories.find(category=>category.sku?.test(sku))?.id||'other';
};
const counterProductName=product=>product.name_ru||product.name_en||product.name_vi||'';
const counterNameOrder=new Intl.Collator('ru',{numeric:true,sensitivity:'base'});
const counterCategoryButtons=$('posCategories');
let counterCategory='all',lastCategoryMarkup,lastMenuMarkup;
function renderCounterCategories(groups){
  const categories=counterCategories.filter(category=>groups.has(category.id)||category.id===counterCategory);
  counterCategoryButtons.hidden=!categories.length;
  const markup=[{id:'all',label:'Все'},...categories].map(({id,label})=>
    '<button type="button" data-pos-category="'+id+'" aria-controls="posProducts">'+
    '<img src="assets/menu-category-art/'+id+'.webp" alt="" width="36" height="36">'+
    label+'</button>').join('');
  if(lastCategoryMarkup!==markup){
    counterCategoryButtons.innerHTML=markup;
    lastCategoryMarkup=markup;
  }
  for(const button of counterCategoryButtons.children){
    button.setAttribute('aria-pressed',String(button.dataset.posCategory===counterCategory));
  }
}
const counterPortion=product=>{
  const unit=({ml:'мл',l:'л',g:'г',kg:'кг',pcs:'шт.'})[product.weight_unit]||'г';
  const value=Number(product.weight_value)||Number(product.weight_g);
  return value>0 ? (unit==='г'?'≈ ':'')+new Intl.NumberFormat('ru').format(value)+' '+unit : '';
};
const counterMenuMoney=new Intl.NumberFormat('ru',{style:'currency',currency:'VND',maximumFractionDigits:0});
const counterPhoto=product=>window.ummaCafeProductPhoto?.(product)||'';
const counterDescription=product=>[product.description_ru||product.description_en||product.description_vi,
  product.ingredients_ru].filter(Boolean).join('\n');
const posPreorderButton=product=>hasPlannedBatch(product)?
  '<button type="button" class="plain-btn" data-pos-preorder="'+esc(product.id)+'"'+
  (product.plannedAvailable<=0?' disabled':'')+' aria-label="Предзаказ: '+esc(counterProductName(product))+'">Предзаказ</button>':'';

function renderCounterProduct(product, eggVariant){
  const {id,price_vnd,available,comboConfiguration}=product;
  const photo=counterPhoto(product), name=counterProductName(product), portion=counterPortion(product);
  const configures=Boolean(comboConfiguration||eggVariant);
  return '<article class="pos-product" data-pos-product="'+esc(id)+'">'+
    '<span class="pos-product-media">'+
    (photo?'<img src="'+esc(photo)+'" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">':'')+
    '<span class="pos-product-no-photo">Фото пока нет</span></span>'+
    '<h3><button type="button" class="pos-product-title" data-pos-open aria-haspopup="dialog">'+esc(name)+'</button></h3>'+
    (portion?'<small class="pos-product-volume">'+esc(portion)+'</small>':'')+
    stockLabel(product)+posPreorderButton(product)+
    '<div class="pos-product-bottom"><b>'+counterMenuMoney.format(price_vnd)+'</b>'+
    '<div class="pos-product-quantity"><button type="button" data-pos-remove="'+esc(id)+'" aria-label="Убрать '+esc(name)+'" hidden>−</button>'+
    '<b data-pos-count hidden></b><button type="button" class="primary pos-product-add" data-pos-add="'+esc(id)+'"'+
    (available<=0&&!comboConfiguration?' disabled':'')+
    (configures?' aria-haspopup="dialog"':'')+(eggVariant?' data-pos-egg':'')+
    ' aria-label="Добавить '+esc(name)+'">+</button></div></div></article>';
}
function menu(){
  const query=$('posSearch').value.trim().toLocaleLowerCase();
  const terms=query ? query.split(/\s+/) : [];
  const groups=new Map();
  const listed=available();
  const variants=new Map(listed.filter(product=>product.variantOf).map(product=>[product.variantOf,product]));
  for(const product of listed){
    if(product.variantOf)continue;
    if(!product.comboConfiguration&&!(product.available>0)&&
       !hasPlannedBatch(product))continue;
    const group=categoryForCounterProduct(product);
    if(!groups.has(group))groups.set(group,[]);
    groups.get(group).push(product);
  }
  renderCounterCategories(groups);
  const sections=[];
  for(const {id,label} of counterCategories){
    if(counterCategory!=='all'&&counterCategory!==id)continue;
    const matches=(groups.get(id)||[]).filter(p=>{
      const text=[p.name_ru,p.name_vi,p.name_en,p.description_ru,p.description_vi,p.description_en,
        p.ingredients_ru,p.weight_value,p.weight_unit==='ml'?'мл':''].join(' ').toLocaleLowerCase();
      return terms.every(term=>text.includes(term));
    });
    if(!matches.length)continue;
    matches.sort((a,b)=>counterNameOrder.compare(counterProductName(a),counterProductName(b))||
      (Number(a.weight_value)||0)-(Number(b.weight_value)||0)||counterNameOrder.compare(a.id,b.id));
    sections.push('<section class="counter-catalog-group" aria-labelledby="pos-group-'+id+'"><h2 id="pos-group-'+id+'">'+label+'</h2>'+
      '<div class="pos-products">'+matches.map(product=>renderCounterProduct(product,variants.get(product.id))).join('')+'</div></section>');
  }
  const markup=sections.join('')||(query?'<p>По этому запросу ничего нет.</p>':'<p>Сейчас нет блюд, доступных для продажи.</p>');
  if(markup!==lastMenuMarkup){
    $('posProducts').innerHTML=markup;
    lastMenuMarkup=markup;
    renderProductCounts();
    if(variants.size)updateEggButtons(new Map(listed.map(product=>[product.id,product])));
  }
}
$('posProducts').addEventListener('error',event=>{
  if(event.target.matches('.pos-product-media img'))event.target.hidden=true;
},true);
const amount=()=>[...cart.values()].reduce((sum,line)=>sum+line.quantity*line.product.price_vnd,0);
const cartItems=()=>[...cart.values()].map(({product,quantity})=>({product_name_ru:product.name_ru||product.name_en||product.name_vi,quantity,
 combo_components:product.comboComponents,preorder_ready_at:product.preorderRevision?product.plannedReadyAt:null}));
const itemsMarkup=items=>'<ul>'+items.map(item=>'<li>'+esc(item.product_name_ru)+' × '+esc(item.quantity)+
 (item.preorder_ready_at?'<small> · Предзаказ к '+esc(batchTime.format(new Date(item.preorder_ready_at)))+'</small>':'')+
 (item.combo_components?.length?'<ul>'+item.combo_components.map(option=>'<li>'+
   esc(option.unit?window.ummaCafeCombo.label(option,posComboView()):option.name_ru+' · '+option.weightG+' г')+'</li>').join('')+'</ul>':'')+
 '</li>').join('')+'</ul>';
const electronicPayment=method=>['qr','bank_transfer'].includes(method);
const closedOrder=order=>['completed','cancelled'].includes(order.status);
const counterCanIssue = order => ["manager", "cashier", "waiter"].includes(order.staffRole) ||
 (order.staffRole === "kitchen" && order.canAcceptPayments === true);
const readyToIssue = order => order.payment_status === "paid" && !order.preorder_waiting && order.status === "ready";
const canIssue = order => counterCanIssue(order) && order.order_type !== "delivery" && (readyToIssue(order) ||
 (order.payment_status === "paid" && !order.preorder_waiting && ["pending", "confirmed", "preparing"].includes(order.status) &&
  (order.status !== "preparing" || !order.accepted_by_telegram_id ||
   String(order.accepted_by_telegram_id) === String(auth.actorId()))));
const canIssuePreorder=order=>counterCanIssue(order)&&order.created_via==='staff'&&order.canAcceptPayments===true&&
 order.payment_status==='paid'&&order.preorder_waiting===true&&order.status==='pending'&&
 ['pickup','dine_in'].includes(order.order_type);
const readyForCounterPickup=order=>readyToIssue(order)&&canIssue(order);
const cashOnDelivery=order=>order.order_type==='delivery'&&order.payment_method==='cash'&&
 order.payment_timing==='on_delivery'&&order.requires_prepayment!==true;
const canPrepareCounterOrder=order=>order.payment_status==='paid'||order.payment_status==='pending'&&cashOnDelivery(order);
const readyForCourier=order=>order.order_type==='delivery'&&order.status==='ready'&&!order.preorder_waiting&&
 !['picked_up','delivered'].includes(order.delivery_status)&&canPrepareCounterOrder(order);
const counterOrderReady=order=>readyForCounterPickup(order)||readyForCourier(order);
const canTakePayment=order=>order.canAcceptPayments===true&&order.payment_status==='pending'&&!closedOrder(order);
const canAddCounterPaymentOrder=order=>Boolean(order&&canTakePayment(order)&&order.created_via==='staff'&&
 ['cash','qr','bank_transfer'].includes(order.payment_method)&&['pending','confirmed','preparing','ready'].includes(order.status)&&
 !order.hasPendingPaymentProof&&!order.green_sm_booking_id&&!['picked_up','delivered'].includes(order.delivery_status));
const canEditCounterOrder=order=>canAddCounterPaymentOrder(order)&&order.payment_method==='cash';
const needsCounterPayment=order=>canTakePayment(order)&&order.payment_timing!=='on_delivery'&&
 ['cash','qr','bank_transfer'].includes(order.payment_method);
const newCounterOrder=order=>order.created_via==='customer'&&canPrepareCounterOrder(order)&&!order.accepted_by_telegram_id&&
 ['pending','confirmed'].includes(order.status);
const canStartCounterOrder=order=>counterCanIssue(order)&&canPrepareCounterOrder(order)&&!order.preorder_waiting&&
 (newCounterOrder(order)||order.created_via==='staff'&&order.order_type==='delivery'&&
  !order.accepted_by_telegram_id&&['pending','confirmed'].includes(order.status));
const canFinishCounterDelivery=order=>order.order_type==='delivery'&&counterCanIssue(order)&&
 order.status==='preparing'&&canPrepareCounterOrder(order)&&!order.preorder_waiting&&
 String(order.accepted_by_telegram_id)===String(auth.actorId());
const locationId=()=>$('posLocation').value;
const internalIssueItems=()=>[...cart.entries()].map(([id,{product,quantity}])=>({
 productId:product.productId||id,label:product.name_ru||product.name_en||product.name_vi,quantity,
 combo:Boolean(product.comboComponents?.length||product.comboSelection),
 planned:Boolean(product.preorderRevision)
}));
window.ummaCounterIssues?.setup({
 api,location:locationId,items:internalIssueItems,
 removeIssuedItems(key,location,items){
  if(location!==locationId()||internalIssueItems().map(item=>item.productId+':'+item.quantity).join(',')!==key)return;
  const issued=new Map();
  for(const {productId,quantity} of items)issued.set(productId,(issued.get(productId)||0)+quantity);
  for(const [id,line] of cart){
   const productId=line.product.productId||id;
   const quantity=Math.min(line.quantity,issued.get(productId)||0);
   if(!quantity)continue;
   issued.set(productId,issued.get(productId)-quantity);
   if(quantity===line.quantity)cart.delete(id);
   else cart.set(id,{...line,quantity:line.quantity-quantity});
  }
  if(!cart.size)resetSaleService();
  renderCart();
 },
 notice(message){result(message);counterStatus(message);},
 stockChanged(){document.dispatchEvent(new Event('umma:stock-changed'));}
});
const foreignMethods=new Set(['rub','tenge','kaspi','sber','usdt']);
const fxMethods=new Set(['usd','eur']);
const bankCurrencies={sber:'RUB',kaspi:'KZT'};
const bankQuotes=new Map(),bankQuoteRequests=new Set();
async function refreshBankQuote(method){
 const currency=bankCurrencies[method];
 if(!currency||bankQuoteRequests.has(method)||bankQuotes.get(method)?.expires>Date.now())return;
 bankQuotes.delete(method);
 bankQuoteRequests.add(method);
 paymentFields();
 try{
  const response=await fetch(base+'cafe-guest-order?paymentQuote='+method,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const quote=await response.json();
  if(response.ok&&quote.ok&&quote.currency===currency&&Number.isFinite(quote.vndPerUnit)&&quote.vndPerUnit>0)
   bankQuotes.set(method,{...quote,expires:Date.now()+60000});
 }catch{
  // The payment server can still fetch and validate a quote when opening the transfer.
 }finally{
  bankQuoteRequests.delete(method);
  paymentFields();
 }
}
let fxQuote=null,fxLoading=false;
const activeFxQuote=()=>payOrder?.guestCashQuote||fxQuote;
const fxCurrency=()=>payOrder?.guestCashQuote?.currency||selectedMethod.toUpperCase();
const fxCash=()=>Boolean(payOrder?.guestCashQuote)||((!payOrder||payOrder.draftFx)&&fxMethods.has(selectedMethod));
const fxReady=()=>fxCash()&&activeFxQuote()?.currency===fxCurrency()&&Date.now()-Date.parse(activeFxQuote().quotedAt)<24*60*60*1000;
const fxFormat=v=>new Intl.NumberFormat('en-US',{style:'currency',currency:fxCurrency(),minimumFractionDigits:2,maximumFractionDigits:2}).format(v);
async function refreshFxQuote(){
 const currency=fxCurrency();if(!fxCash())return;
 fxLoading=true;fxQuote=null;paymentFields();
 try{const response=await api('quote',{currency},'cafe-counter-fx-cash');if(fxCurrency()===currency)fxQuote=response;}
 catch(error){if(fxCurrency()===currency)result(error.message);}
 finally{fxLoading=false;paymentFields();}
}
async function acceptFxCash(order,received){
 const currency=fxCurrency();
 const data=await api('settle',{currency,orderId:order.id,received},'cafe-counter-fx-cash');
 const message=data.replayed?'Заказ уже оплачен. Сдача по чеку: '+money(data.changeVnd)
  :'Получено '+new Intl.NumberFormat('en-US',{style:'currency',currency}).format(received)+' · Сдача '+money(data.changeVnd)+' · Курс '+money(data.rate)+' за 1 '+currency;
 showSettledPayment(order,data,message,data.replayed?message:'Сдача '+money(data.changeVnd));
}
const foreignApi=(action,body)=>api(action,body,'cafe-counter-payment');
let selectedMethod='cash',switchingPayment=false,options=null,optionsLocation='',optionsError=false;
async function refreshMethods(){
 const id=locationId();
 if(!id)return;
 options=null;optionsLocation=id;optionsError=false;paymentFields();
 try{
  const {methods}=await foreignApi('options',{locationId:id});
  if(locationId()!==id)return;
  options=methods||{};
 }catch{
  if(locationId()!==id)return;
  optionsError=true;
 }
 paymentFields();
}
const result=message=>{$('posResult').textContent=message;};
const counterStatus=message=>{$('counterStatus').textContent=message;};
const serviceLabels={pickup:'С собой',dine_in:'На месте',delivery:'Доставка'};
let saleService='',saleDeliveryPoint=null,cafeLocations=[],saleTable=null,tableBillId=null;
function tableNumber(order){
 const name=/^Стол\s*№?\s*([1-6])$/i.exec(order.customer_name||'');
 return name?Number(name[1]):null;
}
const deferredTableOrder=order=>order?.created_via==='staff'&&order.order_type==='dine_in'&&
 order.payment_timing==='later'&&order.requires_prepayment!==true&&tableNumber(order)!==null;
const openTableBill=table=>counterOrders.find(order=>order.location_id===locationId()&&order.order_type==='dine_in'&&
 tableNumber(order)===table&&!closedOrder(order)&&order.payment_status!=='paid');
const tablesReady=()=>loadedLocation===locationId()&&Boolean(locationId())&&!$('counterStatus').dataset.offline;
const tableStatus=message=>{$('counterTableStatus').textContent=message;};
function chooseTable(table){
 const panel=$('counterTablesPanel');if(panel)panel.open=true;
 saleService='dine_in';
 saleTable=table;
 tableBillId=openTableBill(table)?.id||null;
 tableStatus('');
 paymentFields();
}
function renderTables(){
 const order=openTableBill(saleTable);
 const current=(order?.id||null)===tableBillId;
 for(const button of $('counterTableGrid').querySelectorAll('[data-counter-table]')){
  const number=Number(button.dataset.counterTable);
  const bill=openTableBill(number);
  button.setAttribute('aria-pressed',String(number===saleTable));
  button.toggleAttribute('data-occupied',Boolean(bill));
  button.querySelector('small').textContent=bill?money(bill.total_vnd):tablesReady()?'Свободен':'—';
  button.disabled=busy||!locationId();
 }
 const tableOverview=$('counterTableOverview');
 if(tableOverview){const occupied=Array.from($('counterTableGrid').querySelectorAll('[data-occupied]')).length;
  tableOverview.textContent=saleTable?'Стол '+saleTable+' выбран':tablesReady()?'Открытых счетов: '+occupied:'Проверяем счета';}
 const details=$('counterTableItems');
 $('counterTableBill').hidden=!order;
 $('counterTableAddProducts').hidden=!canAddCounterPaymentOrder(order);
 $('counterTableAddProducts').disabled=busy||!tablesReady()||!current;
 $('counterTableEdit').hidden=!canEditCounterOrder(order);
 $('counterTableEdit').disabled=busy||!tablesReady()||!current;
 $('counterTablePay').hidden=!deferredTableOrder(order)||!needsCounterPayment(order);
 $('counterTablePay').disabled=busy||!tablesReady()||!current;
 if(order){
  details.querySelector('summary').textContent='Стол '+saleTable+' · Счёт №'+order.order_number+' · '+money(order.total_vnd);
  const lines=itemsMarkup(order.cafe_order_items||[]);
  if(details.lastElementChild.dataset.lines!==lines){
   details.lastElementChild.innerHTML=lines;
   details.lastElementChild.dataset.lines=lines;
  }
 }
 const hint=$('posTableHint');
 hint.hidden=saleService!=='dine_in';
 hint.textContent=!saleTable?'Выберите столик выше для оплаты после еды.':!current?'Счёт изменился. Выберите столик ещё раз.':
  order&&!deferredTableOrder(order)?'По столику уже открыт заказ. Проверьте его в разделе «Заказы».':
  order&&order.payment_method!=='cash'?'Откройте оплату счёта и выберите наличные, чтобы добавить блюда.':
  'Стол '+saleTable+' · оплата после еды';
}
function saleItems(){
 return [...cart].map(([id,{product,quantity}])=>({productId:product.productId||id,quantity,
  ...(product.preorderRevision?{planRevision:product.preorderRevision}:{}),
  ...(product.eggExtraCount?{comboSelection:{extraEggs:product.eggExtraCount},expectedUnitPriceVnd:product.price_vnd}:
   product.comboSelection?{comboSelection:product.comboSelection,expectedUnitPriceVnd:product.price_vnd}:{})}));
}
const deliveryDetails=()=>saleService==='delivery'?{
 deliveryAddress:$('posDeliveryAddress').value.trim(),customerPhone:$('posDeliveryPhone').value.trim(),
}:{};
function resetSaleService(){
 delete $('counterSale').dataset.basket;
 saleService='';
 saleTable=null;
 tableBillId=null;
 tableStatus('');
 saleDeliveryPoint=null;
 $('posDeliveryMapStatus').textContent='';
 $('posDeliveryMap').textContent='Указать точку на карте';
 $('posDeliveryAddress').value='';
 $('posDeliveryPhone').value='';
}
let counterEditPaymentReload=null;
let counterView='sale',counterReturn='orders',counterOrders=[],loadedLocation='',orderFetch=null,payOrder=null;
let counterUnread=0;
let counterOrdersRevision=0,counterRefreshQueued=false,paymentFrom='sale';
const paymentMethod=()=>payOrder?.paymentMethod==='cash'&&fxCash()?fxCurrency().toLowerCase():payOrder?.paymentMethod||selectedMethod;
const orderMethod=order=>order.foreignPayment?.channel||order.paymentMethod;
const verifiedGuestQr=order=>order?.paymentMethod==='qr'&&order.requiresGuestProof;
const needsPaymentProof=order=>order?.requiresGuestProof&&!verifiedGuestQr(order);
const canSwitchPayment=order=>order?.staffCounter&&order.paymentStatus==='pending'&&!closedOrder(order)&&
 (order.paymentMethod!=='bank_transfer'||order.foreignPayment||order.legacyTransfer);
function settlePayment(order,amounts={}){
 if(verifiedGuestQr(order))return foreignApi('settle',{orderId:order.id,expectedMethod:'qr',expectedAmount:Number(order.totalVnd),verified:true});
 if(order.staffCounter&&['cash','qr'].includes(order.paymentMethod))return foreignApi('settle',{orderId:order.id,expectedMethod:order.paymentMethod,expectedAmount:order.totalVnd,...amounts});
 return api('updatePayment',{orderId:order.id,paymentStatus:'paid',paymentMethod:order.paymentMethod,...amounts},'cafe-kitchen');
}
const paymentDue=()=>Number(payOrder?.totalVnd??amount());
const rubles=kopecks=>new Intl.NumberFormat('ru',{style:'currency',currency:'RUB'}).format(kopecks/100);
const foreignAmount=payment=>payment.currency==='USDT'
 ? new Intl.NumberFormat('ru',{maximumFractionDigits:6}).format(payment.amount)+' USDT'
 : new Intl.NumberFormat('ru',{style:'currency',currency:payment.currency}).format(payment.amount);
const paymentTotal=()=>payOrder?.foreignPayment?foreignAmount(payOrder.foreignPayment)
 :payOrder?.rubKopecks!=null?rubles(payOrder.rubKopecks):money(paymentDue());
const confirmationReady=()=>counterEditPaymentReload!==payOrder?.id&&$('counterPaymentVerified').checked&&
 (!needsPaymentProof(payOrder)||payOrder.hasPendingPaymentProof)&&(
 !payOrder?.foreignPayment||$('counterPaymentReference').value.trim().length>=4
);
function counterPaymentLabel(order){
 if(order.payment_status==='paid')return 'Оплачено';
 if(order.payment_status==='refunded')return 'Возврат';
 if(order.status==='cancelled')return 'Без оплаты';
 if(cashOnDelivery(order))return 'Наличные курьеру';
 if(deferredTableOrder(order)&&order.payment_method==='cash')return 'Оплата после еды';
 if(order.hasPendingPaymentProof)return 'Чек прикреплён';
 return 'Ожидает оплаты';
}
function counterStage(order){
 const delivery=order.order_type==='delivery';
 if(order.status==='cancelled')return 'Отменён';
 if(order.status==='completed')return delivery?'Доставлен':deferredTableOrder(order)?'Счёт закрыт':'Выдан';
 if(delivery&&order.delivery_status==='delivered')return 'Доставлен';
 if(delivery&&order.delivery_status==='picked_up')return 'Курьер в пути';
 if(order.created_via==='customer'&&order.payment_status==='pending'&&electronicPayment(order.payment_method))return 'Проверка оплаты';
 if(order.preorder_waiting)return 'Ожидается партия';
 if(order.status==='ready'&&deferredTableOrder(order))return order.payment_status==='paid'?'Готов к закрытию':'Можно подать';
 if(order.status==='ready')return delivery&&readyForCourier(order)?'Готов к передаче курьеру':
  readyToIssue(order)?'Готов к выдаче':'Готов, выдача после оплаты';
 return {pending:'Новый',confirmed:'Принят',preparing:'Готовится'}[order.status]||'В работе';
}
const counterOrderDate=new Intl.DateTimeFormat('ru-RU',{
 timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'
});

function eggsRemaining(product){
 const used=[...cart.values()].reduce((total,line)=>total+(line.product.eggUnitsPerPortion||0)*line.quantity,0);
 return (product?.eggStockAvailable||0)-used;
}
function updateEggButtons(currentProducts){
 posDishSync?.(currentProducts);
 for(const button of $('posProducts').querySelectorAll('[data-pos-egg]')){
  const id=button.dataset.posAdd;
  button.disabled=busy||(cart.get(id)?.quantity||0)>=Math.min(99,readyLimit(currentProducts.get(id),currentProducts));
 }
}
function renderProductCounts(){
 for(const card of $('posProducts').querySelectorAll('[data-pos-product]')){
  const count=cart.get(card.dataset.posProduct)?.quantity||0;
  const label=card.querySelector('[data-pos-count]');
  label.textContent=count;
  label.hidden=count===0;
  card.querySelector('[data-pos-remove]').hidden=count===0;
 }
}
function renderCart(){
 renderProductCounts();
 $('posCart').innerHTML=cart.size?[...cart].map(([id,{product,quantity}])=>{
  const name=product.name_ru||product.name_en||product.name_vi;
  return '<div class="pos-row"><strong>'+esc(name)+(product.preorderRevision?
    ' · Предзаказ к '+esc(batchTime.format(new Date(product.plannedReadyAt))):'')+'</strong>'+
    (product.comboSelection?'<details><summary>Состав</summary><ul>'+product.comboComponents.map(option=>'<li>'+
       esc(window.ummaCafeCombo.label(option,posComboView()))+'</li>').join('')+'</ul></details>'+
       '<button type="button" class="plain-btn" data-pos-combo-edit="'+esc(id)+'">Изменить</button>':'')+'<span>'+money(product.price_vnd*quantity)+'</span><div><button type="button" data-pos-delta="-1" data-id="'+esc(id)+'" aria-label="Уменьшить количество: '+esc(name)+'">−</button><b>'+quantity+'</b><button type="button" data-pos-delta="1" data-id="'+esc(id)+'" aria-label="Добавить: '+esc(name)+'">+</button></div></div>';
 }).join(''):'<p>Добавьте хотя бы один товар.</p>';
 $('posTotal').textContent=money(amount());
 $('posCartJump').textContent='Корзина · '+money(amount());
 if($('posClearCart'))$('posClearCart').hidden=!cart.size;
 updateCartJump();
 paymentFields();
 syncCustomerScreen();
}
function updateCartJump(){
 $('posCartJump').hidden=!cart.size||currentTab!=='pos'||counterView!=='sale'||$('counterSale').dataset.basket==='open';
}
function syncCounterLocation(){
 const select=$('posLocation'),multiple=select.options.length>1,locked=busy||cart.size>0||counterView==='payment';
 select.disabled=locked;
 $('counterCafeLabel').hidden=!multiple;
 const name=$('counterLocationName'),hint=$('counterLocationHint');
 const clear=$('posClearCart');if(clear)clear.disabled=busy;
 if(name){name.hidden=multiple;name.textContent=select.selectedOptions[0]?.textContent||'Точка не выбрана';}
 if(hint)hint.hidden=!multiple||!locked;
}
function paymentFields(){
 window.ummaCounterIssues?.stock(locationId(),cart.size>0,busy);
 const cash=paymentMethod()==='cash',fx=fxCash()&&!switchingPayment,due=paymentDue(),received=Number($('posCash').value);
 const draft=!payOrder&&cart.size>0;
 const isDelivery=saleService==='delivery';
 const {deliveryAddress,customerPhone}=deliveryDetails();
 const tableSale=saleService==='dine_in'&&saleTable!==null;
 const tableOrder=openTableBill(saleTable);
 const tableReady=tablesReady()&&(tableOrder?.id||null)===tableBillId&&
  (!tableOrder||(deferredTableOrder(tableOrder)&&counterCanIssue(tableOrder)&&tableOrder.payment_method==='cash'));
 const serviceReady=Boolean(saleService)&&(!isDelivery||(deliveryAddress&&customerPhone&&saleDeliveryPoint));
 renderTables();
 $('posDeliveryFields').hidden=!isDelivery;
 $('posService').disabled=busy;
 for(const button of $('posService').querySelectorAll('[data-pos-service]')){
  button.setAttribute('aria-pressed',String(button.dataset.posService===saleService));
 }
 const pending=payOrder?.paymentStatus==='pending'&&!closedOrder(payOrder);
 const validCash=fx?(fxReady()&&Number.isFinite(received)&&received>=0&&Math.abs(Math.round(received*100)/100-received)<1e-8&&Math.floor(received*activeFxQuote().vndPerUnit)>=due):Number.isSafeInteger(received)&&received>=due;
 const currentProducts=new Map(available().map(product=>[product.id,product]));
 updateEggButtons(currentProducts);
 const unavailable=[...cart].some(([id,line])=>{
   const base=currentProducts.get(line.product.productId||id);
   if(line.product.preorderRevision)return !hasPlannedBatch(base)||base.planRevision!==line.product.preorderRevision||line.quantity>base.plannedAvailable;
   if(line.product.eggExtraCount){
    const serving=window.ummaCafeCombo.eggServing(base,line.product.eggExtraCount);
    return !serving||line.quantity>readyLimit(serving,currentProducts)||line.product.price_vnd!==serving.price_vnd;
   }
   if(!line.product.comboSelection)return line.quantity>readyLimit(base,currentProducts);
   const price=window.ummaCafeCombo.quote(base?.comboConfiguration,line.product.comboSelection);
   return !price||line.quantity>price.available||price.price_vnd!==line.product.price_vnd;
 });
 const activeCash=!switchingPayment&&(cash||fx)&&(draft||pending);
 const choosing=draft||switchingPayment;
 const cashReceipt=pending&&payOrder.paymentMethod==='cash';
 const canSwitch=canSwitchPayment(payOrder)&&!switchingPayment;
 const foreign=foreignMethods.has(selectedMethod);
 const selectedAvailable=fx?fxReady():!foreign||options?.[selectedMethod]===true;
 const status=$('counterMethodStatus');
 status.hidden=!choosing||selectedAvailable;
 status.textContent=fx?(fxLoading?'Получаем курс Google Finance…':'Курс недоступен. Валютная оплата заблокирована.')
   :optionsError?'Не удалось проверить реквизиты. Откройте оплату заказа повторно.'
  :!options?'Проверяем реквизиты…'
  :'Для этого способа оплаты ещё не настроены реквизиты.';
 for(const button of $('counterMethodLabel').querySelectorAll('[data-counter-method]')){
  button.disabled=busy||!choosing||(switchingPayment&&fxMethods.has(button.dataset.counterMethod));
  button.setAttribute('aria-pressed',String(button.dataset.counterMethod===selectedMethod));
 }
 $('posForm').hidden=!choosing&&!activeCash;
 $('counterMethodLabel').hidden=!choosing;
 $('counterSwitchHint').hidden=!switchingPayment;
 $('counterCancelSwitch').hidden=!switchingPayment;
 $('counterCancelSwitch').disabled=busy;
 const receipt=$('posReceipt');
 receipt.hidden=!payOrder||switchingPayment||(cashReceipt&&!canSwitch);
 receipt.classList.toggle('counter-cash-actions',cashReceipt);
 $('counterSwitchPayment').hidden=!canSwitch;
 $('counterSwitchPayment').disabled=busy;
 $('posCashLabel').hidden=!activeCash;
 $('posCash').required=activeCash;
  $('posCash').step=fx?'0.01':'1';
  $('posCash').inputMode=fx?'decimal':'numeric';
  $('posCash').placeholder=fx?'Получено '+fxCurrency():'Сколько дал клиент';
  $('posCashLabel').firstChild.textContent=fx?'Получено наличными, '+fxCurrency():'Получено наличными, ₫';
  const fxInfo=$('posFxInfo');
  const bankPreview=choosing&&Object.hasOwn(bankCurrencies,selectedMethod);
  const bankQuote=bankPreview?bankQuotes.get(selectedMethod):null;
  fxInfo.hidden=!fx&&!bankPreview;
  if(fx)fxInfo.textContent=fxReady()?'К оплате ≈ '+fxFormat(Math.ceil(due/activeFxQuote().vndPerUnit*100)/100)+' · 1 '+fxCurrency()+' = '+money(activeFxQuote().vndPerUnit)+' · Google Finance · '+new Date(activeFxQuote().quotedAt).toLocaleString('ru-RU'):'Ожидаем актуальный курс Google Finance';
  else if(bankPreview)fxInfo.textContent=bankQuote?'К оплате ≈ '+foreignAmount({currency:bankQuote.currency,amount:due/bankQuote.vndPerUnit})+' · '+(bankQuote.source==='ExchangeRate-API'?'ExchangeRate-API':'Google Finance')
   :bankQuoteRequests.has(selectedMethod)?'Получаем актуальный курс…':'Курс будет проверен при открытии реквизитов.';
 $('posCash').disabled=!activeCash||busy;
 syncCounterLocation();
 const planned=[...cart.values()].some(line=>line.product.preorderRevision);
 $('counterCheckout').textContent=tableSale?(tableBillId?'Добавить блюда на стол':'Отправить заказ на кухню'):'К оплате';
 $('counterCheckout').disabled=busy||!cart.size||unavailable||!serviceReady||(tableSale&&(!tableReady||planned));
 if(tableSale&&planned)$('posTableHint').textContent='Для оплаты после еды удалите блюда из будущих партий.';
 $('counterSummaryToolbar').hidden=!draft;
 $('counterAddProducts').disabled=busy;
 $('counterPaymentEdit').hidden=!(pending&&canAddCounterPaymentOrder(counterOrders.find(item=>item.id===payOrder.id)));
 $('counterPaymentEdit').disabled=busy||counterEditPaymentReload===payOrder?.id;
 $('posSubmit').disabled=busy||Boolean(payOrder&&counterEditPaymentReload===payOrder.id)||(payOrder?.guestCash===true&&!payOrder.guestCashLoaded)||
  (switchingPayment?(!pending||!selectedAvailable||selectedMethod===orderMethod(payOrder))
   :(!payOrder&&(!draft||unavailable||!selectedAvailable||!serviceReady))||((cash||fx)&&payOrder&&!pending)||(fx&&!validCash));
 $('posSubmit').textContent=switchingPayment?'Сменить способ оплаты':(cash||fx)?'Принять наличные':foreign?'Показать реквизиты':'Показать QR';
 $('posChange').textContent=activeCash&&$('posCash').value?(fx?(fxReady()?(validCash?'Сдача '+money(Math.floor(received*activeFxQuote().vndPerUnit)-due):'Не хватает '+money(Math.max(0,due-Math.floor(received*activeFxQuote().vndPerUnit)))):'Курс недоступен'):(validCash?'Сдача '+money(received-due):'Не хватает '+money(Math.max(0,due-received)))):'';
 const total=paymentTotal();
 $('posCashDue').querySelector('strong').textContent=total;
 const itemsOpen=$('counterPaymentItems')?.open;
 $('counterPaymentSummary').innerHTML=payOrder||draft
  ? '<h2 id="posOrderNumber">'+(payOrder?'Заказ №'+esc(payOrder.orderNumber):'Текущий заказ')+'</h2>'+
   '<p>'+[payOrder?.tableNumber?'Стол '+payOrder.tableNumber:serviceLabels[payOrder?payOrder.orderType:saleService],payOrder?payOrder.deliveryAddress?.split('\nТочка доставки: ')[0]:deliveryAddress].filter(Boolean).map(esc).join(' · ')+'</p>'+
   '<details id="counterPaymentItems"'+(itemsOpen?' open':'')+'><summary>Блюда в заказе</summary>'+
   itemsMarkup(payOrder?.items||cartItems())+'</details><div class="pos-total"><span>'+(payOrder?.paymentStatus==='paid'?'Оплачено':'К оплате')+'</span><strong>'+esc(total)+'</strong></div>'
  : '<p>Добавьте блюда в разделе «Продажа» или выберите заказ в разделе «Заказы».</p>';
}
let proofLoading=null;
function updateProofAction(order){
 const visible=Boolean(order&&order.paymentStatus==='pending'&&!closedOrder(order)&&electronicPayment(order.paymentMethod));
 const button=$('counterOpenProof'),loading=Boolean(order&&proofLoading===order);
 $('counterProofActions').hidden=!visible;
 button.disabled=loading;
 if(order?.requiresGuestProof)$('posConfirmQr').disabled=busy||!confirmationReady();
 button.textContent=loading?'Загружаем чек…':order?.hasPendingPaymentProof?'Открыть чек клиента':'Проверить чек клиента';
}
$('counterOpenProof').onclick=async()=>{
 const order=payOrder;
 if(!order||proofLoading===order||$('counterProofActions').hidden)return;
 proofLoading=order;
 updateProofAction(order);
 const current=()=>currentTab==='pos'&&counterView==='payment'&&payOrder===order&&order.paymentStatus==='pending';
 try{
  const {proofs}=await api('list',{orderId:order.id},'cafe-transfer-proof');
  if(!current())return;
  const pending=(proofs||[]).filter(proof=>proof.status==='pending');
  if(pending.length){
   order.hasPendingPaymentProof=true;
   result('');
   window.ummaKitchen.showPaymentProofs(pending,order.orderNumber);
  }else result('Клиент пока не прикрепил чек.');
 }catch(error){
  if(current())result(error.message||'Не удалось загрузить чек. Попробуйте ещё раз.');
 }finally{
  if(proofLoading===order)proofLoading=null;
  updateProofAction(payOrder);
 }
};
function showPayment(order,payment=null){
 switchingPayment=false;
 if(order?.id!==payOrder?.id||order?.paymentStatus!=='pending'||order?.paymentMethod!==payOrder?.paymentMethod){
  $('counterPaymentVerified').checked=false;
  $('counterPaymentReference').value='';
 }
 payOrder=order;
 syncPaymentChat();

 updateProofAction(order);
 if(order?.paymentMethod==='bank_transfer'&&payment)order.foreignPayment=payment;
 $('posReceipt').hidden=!order;
 $('posQr').replaceChildren();
 const bank=$('counterBankDetails');
 bank.hidden=true;
 bank.textContent='';
 if(order){
  const pending=order.paymentStatus==='pending'&&!closedOrder(order);
  const electronic=electronicPayment(order.paymentMethod);
  if(pending&&payment?.account){
   bank.hidden=false;
   if(payment.qrPayload)drawQr($('posQr'),payment.qrPayload);
   bank.textContent=[payment.bankName,payment.recipient,
    payment.network?'Сеть '+payment.network:null,
    (payment.network?'Кошелёк ':payment.currency?'Реквизиты ':'Счёт ')+payment.account,
    payment.reference?'Назначение '+payment.reference:null,
   ].filter(Boolean).join('\n');
  }else if(pending&&payment?.qrPayload)drawQr($('posQr'),payment.qrPayload);
  const canConfirm=pending&&electronic&&(Boolean(payment)||order.legacyTransfer===true);
  $('counterPaymentVerification').hidden=!canConfirm;
  $('counterPaymentReferenceLabel').hidden=!order.foreignPayment;
  $('counterPaymentReferenceLabel').firstChild.textContent=order.foreignPayment?.currency==='USDT'?'Хеш транзакции':'Номер операции';
  $('posConfirmQr').hidden=!canConfirm;
  $('posConfirmQr').disabled=busy||!confirmationReady();
  $('posReloadQr').hidden=!(pending&&electronic&&!canConfirm);
  $('posShowScreen').hidden=!(pending&&order.paymentMethod==='qr'&&payment&&screen());
  $('counterNewSale').hidden=pending||paymentFrom==='orders';
  $('counterPaymentBack').textContent=paymentFrom==='orders'||order.paymentStatus==='paid'?'К заказу':'К продаже';
  $('posPaymentHint').textContent=order.paymentStatus==='paid'?(order.tableNumber?'Счёт оплачен.':'Оплачено. Назовите гостю номер заказа.')
   :!pending?'Заказ закрыт.'
   :order.paymentMethod==='cash'?''
   :!canConfirm?'Платёжные реквизиты пока недоступны.'
   :needsPaymentProof(order)&&!order.hasPendingPaymentProof?'Ожидаем чек от клиента.':order.foreignPayment?.currency==='USDT'?'Сверьте поступление в кошельке в указанной сети.'
   :'Сверьте фактическое поступление в банке.';
 }
 paymentFields();
 syncCustomerScreen();
}
async function paymentDetails(order){
 if(order.paymentStatus!=='pending'||closedOrder(order))return null;
 if(order.paymentMethod==='bank_transfer'){
  const info=await foreignApi('details',{orderId:order.id});
  order.legacyTransfer=info.counter===false;
  if(info.paymentStatus)order.paymentStatus=info.paymentStatus;
  if(info.paymentMethod)order.paymentMethod=info.paymentMethod;
  if(info.status)order.status=info.status;
  return info.payment;
 }
 if(order.paymentMethod==='cash'&&order.guestCash){
  const info=await foreignApi('details',{orderId:order.id});
  order.guestCashQuote=info.cashQuote;
  order.guestCashLoaded=true;
 }
 if(order.paymentMethod!=='qr')return null;
 const {payment}=await api('payment',{orderId:order.id});
 if(!payment)throw Error('Не удалось получить реквизиты для этого заказа. Обновите статус заказа.');
 return payment;
}
async function acceptCash(order,received){
 const change=received-Number(order.totalVnd);
 const settled=await settlePayment(order,{tenderedAmountVnd:received,changeGivenVnd:change});
 const changeNote='Сдача '+money(change);
 showSettledPayment(order,settled,'Получено '+money(received)+' · '+changeNote,changeNote);
}
function showSettledPayment(order,settled,message,counterNote=''){
 const paid=settled?.order;
 const paidElsewhere=paid&&Object.hasOwn(paid,'paidByTelegramId')&&String(paid.paidByTelegramId)!==String(auth.actorId());
 const warning=paidElsewhere?'Заказ уже оплачен. Повторно деньги не принимайте.':'';
 order.counterPaymentNote=warning||counterNote;
 order.paymentStatus='paid';
 order.status=paid?.status||order.status;
 const listed=counterOrders.find(item=>item.id===order.id);
 if(listed){
  listed.payment_status='paid';
  if(paid?.status)listed.status=paid.status;
  renderCounterOrders();
 }
 $('posCash').value='';
 showPayment(order);
 result(warning||message);
}
async function switchOrderPayment(){
 const order=payOrder,method=selectedMethod;
 busy=true;
 paymentFields();
 result('Меняем способ оплаты…');
 try{
  const changed=await foreignApi('switch',{orderId:order.id,method,expectedMethod:orderMethod(order)});
  const next={...order,paymentMethod:changed.paymentMethod,paymentStatus:changed.paymentStatus,status:changed.status,
   rubKopecks:null,foreignPayment:null,legacyTransfer:false};
  $('posCash').value='';
  $('counterPaymentVerified').checked=false;
  $('counterPaymentReference').value='';
  showPayment(next,changed.payment);
  if(next.paymentMethod==='qr'){
   showPayment(next,await paymentDetails(next));
  }
  result('Способ оплаты изменён.');
 }catch(error){result(error.message);}
 finally{busy=false;paymentFields();void refreshCounterOrders({afterMutation:true});}
}
$('counterSwitchPayment').onclick=()=>{
 if(busy||!canSwitchPayment(payOrder))return;
 switchingPayment=true;
 selectedMethod=orderMethod(payOrder);
 result('');
 paymentFields();
 if(optionsLocation!==locationId()||optionsError)void refreshMethods();
 $('counterMethodLabel').querySelector('button:not([disabled])')?.focus();
};
$('counterCancelSwitch').onclick=()=>{
 if(busy)return;
 switchingPayment=false;
 result('');
 paymentFields();
 $('counterSwitchPayment').focus();
};
async function sell(event){
 event.preventDefault();
 if(busy||$('posSubmit').disabled)return;
 if(switchingPayment){await switchOrderPayment();return;}
 const method=paymentMethod(),cash=method==='cash',fx=fxMethods.has(method),foreign=foreignMethods.has(method),due=paymentDue(),received=Number($('posCash').value);
 if(fx&&(!fxReady()||!$('posCash').value||!Number.isFinite(received)||Math.abs(Math.round(received*100)/100-received)>=1e-8||Math.floor(received*activeFxQuote().vndPerUnit)<due)){result('Проверьте курс и полученную сумму в '+fxCurrency());return;}
 if(cash&&(!$('posCash').value||!Number.isSafeInteger(received)||received<due)){result('Введите полученную сумму не меньше '+money(due));return;}
 busy=true;
 paymentFields();
 result(payOrder?'Сохраняем оплату…':'Создаём заказ…');
 let created=payOrder,details=null;
 try{
  if(!created){
   const items=cartItems();
   const fulfillment={orderType:saleService,...deliveryDetails()};
   if(saleService==='delivery'&&$('posDeliveryPhone').deliveryPhone){
    fulfillment.customerPhone=$('posDeliveryPhone').deliveryPhone();
    if(!fulfillment.customerPhone)throw Error('Укажите телефон получателя.');
   }
   if(saleDeliveryPoint&&saleService==='delivery'){
    fulfillment.deliveryAddress=fulfillment.deliveryAddress.replace(/^Точка доставки:.*$/gm,'').trim()+
     '\nТочка доставки: '+window.ummaMapLinks.coords(saleDeliveryPoint);
    fulfillment.dispatchMode='manual';
   }
   const common={initData:auth.credential(),staffOrder:true,locationId:locationId(),...fulfillment,
    items:saleItems()};
   const response=await window.ummaCafeRequests.request(base+(foreign?'cafe-counter-payment':'create-cafe-order'),foreign
    ? {...common,action:'create',method}
    : {...common,paymentMethod:fx?'cash':method,paymentTiming:'now',customerName:'Гость',customerPhone:common.customerPhone||'',customerNote:''});
   const data=await response.json();
   if(!response.ok||!data.ok||!data.order)throw Error(data.error||'Заказ не подтверждён');
   created={...fulfillment,...data.order,items,staffCounter:true,draftFx:fx,paymentMethod:data.paymentMethod||(foreign?'bank_transfer':fx?'cash':method),paymentStatus:data.paymentStatus||'pending',status:data.status||data.order.status};
   details=data.payment;
   // Creation committed. Keep the server order even if a later payment or display call fails.
   cart.clear();
   resetSaleService();
   showPayment(created);
   renderCart();
  }
  if(fx){
   if(Number(created.totalVnd)!==due)throw Error('Цена изменилась. Сверьте итог и повторите оплату.');
   await acceptFxCash(created,received);
  }else if(cash){
   if(Number(created.totalVnd)!==due)throw Error('Цена изменилась. Сверьте новый итог и подтвердите оплату.');
   await acceptCash(created,received);
  }else{
   showPayment(created,details||await paymentDetails(created));
   result('');
  }
 }catch(error){result((created?'Заказ №'+created.orderNumber+' уже создан. ':'')+error.message);}
 finally{busy=false;paymentFields();void refreshCounterOrders({afterMutation:true});}
}
function counterOrderButton(order,action,label,primary=true){
 return '<button type="button"'+(primary?' class="primary"':'')+' data-counter-action="'+action+
  '" data-order-id="'+esc(order.id)+'"'+(busy||$('counterStatus').dataset.offline?' disabled':'')+'>'+label+'</button>';
}
function counterDeliveryDetails(order){
 const raw=order.delivery_address||'';
 const address=raw.replace(/\s*Точка доставки:.*$/im,'').trim();
 const maps=window.ummaMapLinks;
 const point=maps?.parseAddress?.(raw.replace(/\s*Точка доставки: */i,'\nТочка доставки: '));
 const phone=String(order.customer_phone||'').replace(/[^+0-9]/g,'');
 return '<dl class="counter-order-info">'+
  (order.customer_name?'<div><dt>Клиент</dt><dd>'+esc(order.customer_name)+'</dd></div>':'')+
  (phone?'<div><dt>Телефон</dt><dd><a href="tel:'+esc(phone)+'">'+esc(order.customer_phone)+'</a></dd></div>':'')+
  (address||point?'<div><dt>Адрес</dt><dd>'+esc(address)+
   (point?'<a href="'+esc(maps.googlePlace(point))+'" target="_blank" rel="noopener noreferrer">На карте</a>':'')+'</dd></div>':'')+'</dl>';
}
function counterOrderMarkup(order){
 const mayPay=needsCounterPayment(order);
 const table=tableNumber(order), deferred=deferredTableOrder(order);
 const delivery=order.order_type==='delivery';
 const grab=delivery?window.ummaGrabTracking?.staffCard(order.grab_delivery)||'':'';
 const grabActive=order.grab_delivery&&order.grab_delivery.canUseManual!==true;
 const green=delivery&&!grabActive&&counterCanIssue(order)&&window.ummaGreenSm?.handles(order)
  ? window.ummaGreenSm.card(order,me.locations.find(location=>location.id===order.location_id)) : '';
 const transfer=window.ummaGreenSm?.transfer(order,auth.actorId())||'';
 const requestedCash=Number(order.requested_cash_vnd),due=Number(order.total_vnd);
 const changeNote=cashOnDelivery(order)&&order.payment_status==='pending'&&!closedOrder(order)&&requestedCash>=due&&requestedCash>0
  ?requestedCash===due?'Без сдачи':'Сдача '+money(requestedCash-due)+' с '+money(requestedCash):'';
 const fresh=newCounterOrder(order);
 const ready=counterOrderReady(order);
 const start=canStartCounterOrder(order);
 const issue=canIssuePreorder(order)?counterOrderButton(order,'issue-preorder','Заказ выдан'):
  canIssue(order)?counterOrderButton(order,'issue',deferred?'Закрыть заказ':ready?'Выдано':'Собрать и выдать',!start):'';
 const action=mayPay?counterOrderButton(order,'pay',deferred?'Оплатить счёт':order.hasPendingPaymentProof?'Проверить оплату':order.payment_method==='cash'?'Принять оплату':'Открыть оплату'):
  start?counterOrderButton(order,'start','Взять в работу'):canFinishCounterDelivery(order)?counterOrderButton(order,'ready','Заказ готов'):issue;
 const actor=order.preparationActor&&order.status==='preparing'?
  '<p>'+esc((order.preparation_station==='kitchen'?'Готовится на кухне':'Собирается на стойке')+' · '+order.preparationActor)+'</p>':'';
 const edit=canEditCounterOrder(order)?counterOrderButton(order,'edit','Изменить заказ',false):'';
 const message=order.created_via==='customer'&&!$('counterMessagesTab').hidden?'<button type="button" data-order-chat="'+esc(order.id)+'">Написать клиенту</button>':'';
 const paymentNote=payOrder?.id===order.id&&order.payment_status==='paid'&&!closedOrder(order)?payOrder.counterPaymentNote:'';
 const paymentClass=order.payment_status==='paid'?'is-paid':order.payment_status==='pending'&&!closedOrder(order)?'is-due':'';
 const createdAt=Date.parse(order.created_at);
 const source=order.created_via==='staff'?'У стойки':'Из приложения';
 const items=order.cafe_order_items||[];
 return '<article class="counter-card'+(ready?' counter-card--ready':'')+(fresh?' counter-card--new':'')+
  '" data-counter-order="'+esc(order.id)+'">'+
  '<details class="counter-order-details"><summary><span class="counter-order-ident">'+
  (fresh?'<span class="counter-order-mark is-new" aria-hidden="true"></span>':'')+
  '<strong>№'+esc(order.order_number)+'</strong></span><strong class="counter-order-total">'+money(order.total_vnd)+'</strong>'+
  '<small class="counter-order-stage">'+esc(table?'Стол '+table:serviceLabels[order.order_type]||'')+' · '+esc(counterStage(order))+'</small>'+
  '<span class="counter-order-payment '+paymentClass+'">'+counterPaymentLabel(order)+'</span>'+
  (readyForCourier(order)&&order.delivery_status==='waiting_courier'?'<small>Ожидает курьера</small>':'')+
  (readyForCourier(order)&&order.delivery_status==='courier_assigned'?'<small>Курьер назначен</small>':'')+
  ((changeNote||paymentNote)?'<small class="counter-order-payment-note">'+esc(changeNote||paymentNote)+'</small>':'')+'</summary>'+
  '<div class="counter-order-body"><p class="counter-order-meta">'+source+
  (Number.isFinite(createdAt)?' · <time datetime="'+esc(order.created_at)+'">'+counterOrderDate.format(createdAt)+'</time>':'')+'</p>'+
  (items.length?itemsMarkup(items):'')+(delivery?counterDeliveryDetails(order):'')+
  (order.special_request_scheduled_at?'<p class="counter-order-note">'+esc(window.ummaAssortmentCopy?.text('scheduled')||'')+' · '+esc(new Intl.DateTimeFormat(document.documentElement.lang||'ru',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(order.special_request_scheduled_at)))+'</p>':'')+
  (order.customer_note?'<p class="counter-order-note"><strong>Комментарий</strong> '+esc(order.customer_note)+'</p>':'')+
  actor+(start?issue:'')+
  '</div></details>'+
  (action||edit||message||green||grab||transfer?'<div class="counter-order-actions">'+action+edit+message+grab+green+transfer+'</div>':'')+'</article>';
}
function setCounterBadge(id,label,count,description){
 const badge=$(id);
 const value=count?String(count):'';
 if(badge.textContent!==value)badge.textContent=value;
 badge.hidden=!count;
 badge.parentElement.setAttribute('aria-label',count?label+' · '+description+': '+count:label);
}
function syncCounterReadyShortcut(){
 const filtered=counterView==='orders'&&$('counterOrderFilter').value==='ready'&&
  !$('counterOrderSearch').value.trim()&&!$('counterOrderType').value;
 $('counterReadyOpen').hidden=filtered||!$('counterReadyMessage').textContent;
}
function renderCounterReady(ready){
 const numbers=ready.slice(0,3).map(order=>'№'+order.order_number).join(', ');
 const message=ready.length===1?'Выдать заказ '+numbers
  :ready.length?'К выдаче: '+numbers+(ready.length>3?' и ещё '+(ready.length-3):''):'';
 const label=$('counterReadyMessage');
 if(label.textContent!==message)label.textContent=message;
 syncCounterReadyShortcut();
 window.ummaKitchenLive?.updateCounterIssues?.(ready);
}
function renderCounterOrders(){
 renderTables();
 const search=$('counterOrderSearch').value.trim().replace(/^№\s*/,'');
 const filter=$('counterOrderFilter').value;
 const type=$('counterOrderType').value;
 const shown=counterOrders.filter(order=>{
  if(type&&order.order_type!==type)return false;
  if(search&&!String(order.order_number).includes(search))return false;
  if(filter==='closed')return closedOrder(order);
  if(closedOrder(order))return filter==='active'&&Boolean(search);
  if(filter==='payment')return needsCounterPayment(order);
  if(filter==='paid')return order.payment_status==='paid';
  if(filter==='preparing')return order.status==='preparing';
  if(filter==='ready')return counterOrderReady(order);
  return true;
 });
 if(filter==='active')shown.sort((a,b)=>Number(newCounterOrder(b))-Number(newCounterOrder(a))||
  Number(readyForCounterPickup(b))-Number(readyForCounterPickup(a))||
  Number(counterOrderReady(b))-Number(counterOrderReady(a)));
 const payments=counterOrders.filter(needsCounterPayment).length;
 const attention=counterOrders.filter(order=>newCounterOrder(order)||needsCounterPayment(order)).length;
 setCounterBadge('counterOrderBadge','Заказы',attention,'Требуют внимания');
 $('counterPaymentFilter').textContent='К оплате · '+payments;
 document.querySelector('[data-counter-filter="ready"]').textContent='Готовые · '+counterOrders.filter(counterOrderReady).length;
 for(const button of document.querySelectorAll('[data-counter-filter]')){
  button.setAttribute('aria-pressed',String(button.dataset.counterFilter===filter));
 }
 const filters=$('counterOrderFilter').closest('details');
 const filterLabel=filter==='paid'||filter==='preparing'?$('counterOrderFilter').selectedOptions[0].textContent:'';
 const typeLabel=type?serviceLabels[type]:'';
 filters.querySelector('summary').textContent=[filterLabel,typeLabel].filter(Boolean).join(' · ')||'Фильтры';
 renderCounterReady(counterOrders.filter(readyForCounterPickup));
 const empty=$('counterStatus').dataset.offline?'Не удалось загрузить заказы.':loadedLocation!==locationId()?'Загружаем заказы…':
  search||type?'Заказы не найдены.':({ready:'Готовых заказов пока нет.',payment:'Нет заказов к оплате.',
   closed:'Завершённых заказов пока нет.'}[filter]||'Заказов в этом списке пока нет.');
 const root=$('counterOrderList');
 const existing=new Map([...root.querySelectorAll('[data-counter-order]')].map(card=>[card.dataset.counterOrder,card]));
 const active=document.activeElement;
 let next=root.firstElementChild;
 for(const order of shown){
  const markup=counterOrderMarkup(order);
  let card=existing.get(order.id);
  existing.delete(order.id);
  if(card?.orderMarkup!==markup){
   const template=document.createElement('template');
   template.innerHTML=markup;
   const updated=template.content.firstElementChild;
   updated.orderMarkup=markup;
   if(card){
    updated.querySelector('details').open=card.querySelector('details').open;
    if(next===card)next=updated;
    card.replaceWith(updated);
    if(card.contains(active))updated.querySelector('summary').focus({preventScroll:true});
   }
   card=updated;
  }
  if(card!==next)root.insertBefore(card,next);
  next=card.nextElementSibling;
 }
 for(const card of existing.values()){
  if(card.contains(active))$('counterOrdersHeading').focus({preventScroll:true});
  card.remove();
 }
 const placeholder=root.querySelector('.counter-orders-empty');
 if(shown.length)placeholder?.remove();
 else if(placeholder)placeholder.textContent=empty;
 else{
  const message=document.createElement('p');
  message.className='counter-orders-empty';
  message.textContent=empty;
  root.append(message);
 }
}
async function refreshCounterOrders({afterMutation=false}={}){
 if(afterMutation)counterOrdersRevision++;
 if(currentTab!=='pos'||document.hidden)return;
 const selected=locationId();
 if(!selected)return;
 if(orderFetch!==null){counterRefreshQueued=true;return;}
 if(busy)return;
 const revision=counterOrdersRevision;
 const current=()=>currentTab==='pos'&&locationId()===selected&&revision===counterOrdersRevision;
 orderFetch=selected;
 try{
  const requestedAt=Date.now();
  const {orders}=await api('list',{includePaymentProof:true},'cafe-kitchen');
  if(!current()||busy||!Array.isArray(orders))return;
  counterOrders=orders.filter(order=>order.location_id===selected&&['pickup','dine_in','delivery'].includes(order.order_type)&&
   (order.source_module??'cafe')==='cafe'&&!order.cafe_order_items?.some(item=>item.product_name_ru?.startsWith('Market · ')))
   .sort((a,b)=>Number(b.created_via==='staff')-Number(a.created_via==='staff')||Date.parse(b.created_at)-Date.parse(a.created_at));
  loadedLocation=selected;
  if($('counterStatus').dataset.offline){delete $('counterStatus').dataset.offline;counterStatus('');}
  renderCounterOrders();
  if(counterView==='sale')paymentFields();
  window.ummaKitchenLive?.updateCounterPayments(counterOrders,selected,requestedAt);
  window.ummaKitchenLive?.update(counterOrders);
  const open=payOrder,latest=counterOrders.find(order=>order.id===open?.id);
  if(latest&&counterEditPaymentReload===latest.id){
   counterEditPaymentReload=null;
   paymentFields();
  }
  if(open&&latest){
   const hasProof=latest.hasPendingPaymentProof;
   open.requiresGuestProof=latest.requiresGuestPaymentProof===true;
   if(open.requiresGuestProof&&hasProof&&!open.hasPendingPaymentProof&&$('posPaymentHint').textContent==='Ожидаем чек от клиента.'){
    $('posPaymentHint').textContent='Сверьте фактическое поступление.';
   }
   open.hasPendingPaymentProof=hasProof;
   updateProofAction(open);
  }
  syncPaymentChat();
  $('counterPaymentEdit').hidden=!(open?.paymentStatus==='pending'&&canAddCounterPaymentOrder(latest));
  const changedTotal=open&&latest&&Number(open.totalVnd)!==Number(latest.total_vnd);
  const changedLines=Array.isArray(latest?.cafe_order_items)&&
   JSON.stringify(open.items)!==JSON.stringify(latest.cafe_order_items);
  if(open&&latest&&!busy&&(changedTotal||changedLines||open.paymentMethod!==latest.payment_method||open.paymentStatus!==latest.payment_status||closedOrder(open)!==closedOrder(latest))){
   const changed=open.paymentMethod!==latest.payment_method;
   if(changed||changedTotal){$('counterPaymentVerified').checked=false;$('counterPaymentReference').value='';}
   if(changed||changedTotal||latest.payment_status!=='pending')$('posCash').value='';
   const next={...open,totalVnd:latest.total_vnd,items:latest.cafe_order_items,paymentStatus:latest.payment_status,status:latest.status,paymentMethod:latest.payment_method,
    rubKopecks:changed?null:open.rubKopecks,guestCashQuote:changed?null:open.guestCashQuote,guestCashLoaded:changed?false:open.guestCashLoaded,foreignPayment:changed?null:open.foreignPayment,legacyTransfer:changed?false:open.legacyTransfer};
   showPayment(next);
   // Line reconciliation also re-renders the payment panel. Reload server-verified details
   // even when the amount/method is unchanged; otherwise the QR and confirmation disappear.
   if((changed||changedTotal||changedLines)&&next.paymentStatus==='pending'){
    const payment=await paymentDetails(next);
    if(current()&&payOrder===next&&!busy)showPayment(next,payment);
   }
   if(current()&&payOrder===next&&!busy){
    const paidElsewhere=open.paymentStatus==='pending'&&next.paymentStatus==='paid';
    if(paidElsewhere){
     const warning='Заказ уже оплачен. Повторно деньги не принимайте.';
     if(next.paymentMethod==='cash')next.counterPaymentNote=warning;
     result(warning);
    }else if(changedTotal&&changed&&open.paymentMethod==='bank_transfer'&&next.paymentStatus==='pending'){
      switchingPayment=true;
      selectedMethod=orderMethod(open)==='bank_transfer'?'qr':orderMethod(open);
      paymentFields();
      if(optionsLocation!==locationId()||optionsError)void refreshMethods();
      result('Товары добавлены. Выберите способ оплаты заново.');
     }else if(changedTotal)result('Сумма счёта изменилась. Используйте новый QR или сумму.');
    else if(changed)result('Способ оплаты обновился на другой стойке.');
   }
  }
  if(current()&&!busy&&counterView==='payment'&&paymentFrom==='sale'&&
   latest?.id===payOrder?.id&&latest?.payment_status==='paid')openPaidCounterSale();
 }catch{
  if(current()&&!busy){
   $('counterStatus').dataset.offline='true';
   counterStatus('Не удалось обновить заказы. Нажмите «Обновить».');
   renderCounterOrders();
  }
 }finally{
  orderFetch=null;
  if(counterRefreshQueued){
   counterRefreshQueued=false;
   void refreshCounterOrders();
  }
 }
}
function syncCounterMessageAlert(){
 $('counterMessageAlert').hidden=counterView==='messages'||!counterUnread||$('counterMessagesTab').hidden;
}
function setCounterView(view,{draft=false,from='sale',refresh=true,openUnread=false,orderId=null}={}){
 if(currentTab!=='pos')return;
 const ids={sale:'counterSale',payment:'counterPayment',orders:'counterOrders',messages:'webMessages'};
 counterView=view;
 if($('counterSettings'))$('counterSettings').open=false;
 $('webPos').dataset.counterScreen=view;
 syncCounterLocation();
 syncCounterMessageAlert();
 if(view==='messages'){ $('counterMessagesHost').append($('webMessages')); }else if($('webMessages').parentElement===$('counterMessagesHost')) $('webPos').before($('webMessages'));
 $('counterMessagesHost').hidden=view!=='messages';
 if(view==='payment'){
  if(!$('counterStatus').dataset.offline)counterStatus('');
  paymentFrom=from;
  $('counterPaymentBack').textContent=from==='orders'?'К заказу':'К продаже';
 }
 const activeView=view==='payment'?paymentFrom:view;
 for(const [name,id] of Object.entries(ids))$(id).hidden=name!==view;
 document.querySelectorAll('[data-counter-view]').forEach(button=>{
  if(button.dataset.counterView===activeView)button.setAttribute('aria-current','page');
  else button.removeAttribute('aria-current');
 });
 if(draft){resetSaleService();selectedMethod='cash';fxQuote=null;$('posCash').value='';result('');showPayment(null);}
 if(view==='payment'){
  paymentFields();
  if(!payOrder&&cart.size&&(optionsLocation!==locationId()||optionsError))void refreshMethods();
 }
 if(view==='orders'){
  renderCounterOrders();
  showPickupPair();
  if(refresh)void refreshCounterOrders();
 }else syncCounterReadyShortcut();
 updateCartJump();
 syncCustomerScreen();
 if(view==='messages')document.dispatchEvent(new CustomEvent('umma:counter-messages',{detail:{openUnread,orderId}}));
 else document.dispatchEvent(new CustomEvent('umma:staff-tab',{detail:'pos'}));
 $('counterContent').scrollTop=0;
 syncCounterChatViewport();
 if(document.body.classList.contains('counter-cash-keyboard'))syncCashKeyboard();
}
function tableOrderSaved(order,added){
 cart.clear();
 delete $('counterSale').dataset.basket;
 tableBillId=order.id;
 showPayment(null);
 tableStatus((added?'Дозаказ отправлен':'Заказ отправлен')+' · Счёт №'+order.orderNumber+' · '+money(order.totalVnd));
 renderCart();
}
async function sendTableOrder(){
 const bill=openTableBill(saleTable);
 const items=saleItems();
 busy=true;
 paymentFields();
 tableStatus('Отправляем заказ на кухню…');
 try{
  const payload=bill?{action:'addItems',orderId:bill.id,items}:{
   staffOrder:true,locationId:locationId(),items,orderType:'dine_in',paymentMethod:'cash',
   paymentTiming:'later',customerName:'Стол №'+saleTable,
  };
  const response=await window.ummaCafeRequests.request(base+(bill?'cafe-kitchen':'create-cafe-order'),
   {...payload,initData:auth.credential()});
  const data=await response.json();
  if(!response.ok||!data.ok)throw Error(data.error||'Заказ не подтверждён.');
  tableOrderSaved(bill?{id:data.orderId,orderNumber:data.orderNumber,totalVnd:data.totalVnd}:data.order,Boolean(bill));
 }catch(error){
  tableStatus(/Bill is already closed for additions/.test(error.message)?'Счёт уже на оплате. Проверьте его состояние.':error.message);
 }finally{
  busy=false;
  paymentFields();
  void refreshCounterOrders({afterMutation:true});
  document.dispatchEvent(new Event('umma:stock-changed'));
 }
}
const preorderHandover=$('counterPreorderHandover');
function counterOrderAction(event){
 const button=event.target.closest('[data-counter-action]');
 if(!button||busy||$('counterStatus').dataset.offline)return;
 const order=counterOrders.find(order=>order.id===button.dataset.orderId);
 if(!order)return;
 const action=button.dataset.counterAction;
 if(action==='edit'){void openCounterEdit(order);return;}
 if(action==='issue-preorder'){
  if(!canIssuePreorder(order))return;
  preorderHandover.dataset.orderId=order.id;
  $('counterPreorderHandoverTitle').textContent='Закрыть заказ №'+order.order_number+'?';
  $('counterPreorderHandoverItems').innerHTML=itemsMarkup(order.cafe_order_items||[]);
  preorderHandover.showModal();
  return;
 }
 void applyCounterOrderAction(order,action);
}
$('counterPreorderHandoverConfirm').onclick=()=>{
 const order=counterOrders.find(order=>order.id===preorderHandover.dataset.orderId);
 preorderHandover.close();
 if(busy||$('counterStatus').dataset.offline||!order)return;
 if(canIssuePreorder(order)||canIssue(order))void applyCounterOrderAction(order,'issue-preorder');
};
async function applyCounterOrderAction(order,action){
 const issue=action==='issue'||action==='issue-preorder';
 if(action==='issue'&&!canIssue(order))return;
 if(action==='pay'&&!needsCounterPayment(order))return;
 if(action==='start'&&!canStartCounterOrder(order))return;
 if(action==='ready'&&!canFinishCounterDelivery(order))return;
 busy=true;
 paymentFields();
 renderCounterOrders();
 try{
  if(issue){
   const note=action==='issue-preorder'?'counter_preorder_handover':'counter_pickup_call';
   await api('updateStatus',{orderId:order.id,status:'completed',note},'cafe-kitchen');
   order.status='completed';
   order.preorder_waiting=false;
   counterStatus('');
  }else if(action==='start'||action==='ready'){
   const status=action==='start'?'preparing':'ready';
   await api('updateStatus',{orderId:order.id,status},'cafe-kitchen');
   order.status=status;
   if(action==='start')order.accepted_by_telegram_id=auth.actorId();
   counterStatus('');
  }else{
   const target={tableNumber:deferredTableOrder(order)?tableNumber(order):null,id:order.id,orderNumber:order.order_number,totalVnd:order.total_vnd,paymentStatus:order.payment_status,
    paymentMethod:order.payment_method,status:order.status,items:order.cafe_order_items,rubKopecks:order.rub_payment_kopecks,orderType:order.order_type,
    deliveryAddress:order.delivery_address,hasPendingPaymentProof:order.hasPendingPaymentProof,requiresGuestProof:order.requiresGuestPaymentProof===true,guestCash:order.created_via==='customer'&&order.customer_telegram_id==null,staffCounter:order.created_via==='staff'&&
     (order.order_type==='pickup'||order.order_type==='dine_in'&&(order.payment_timing==='now'||deferredTableOrder(order))||
      order.order_type==='delivery'&&order.requires_prepayment)};
   $('posCash').value='';
   result('');
   setCounterView('payment',{from:counterView==='sale'?'sale':'orders'});
   showPayment(target);
   showPayment(target,await paymentDetails(target));
  }
 }catch(error){
  if(issue&&error.message==='Order already has this status'){
   order.status='completed';
   counterStatus('');
  }else if(action!=='pay'&&['Order already has this status','Order already accepted by another employee'].includes(error.message)){
   counterStatus('Обновляем заказ №'+order.order_number+' · статус уже изменился.');
  }else if(action!=='pay')counterStatus(error.message);
  else result(error.message);
 }finally{busy=false;paymentFields();renderCounterOrders();void refreshCounterOrders({afterMutation:action!=='pay'});}
}

$('posForm').onsubmit=sell;
$('counterMethodLabel').onclick=event=>{
 const button=event.target.closest('[data-counter-method]');
 if(!button||busy)return;
 selectedMethod=button.dataset.counterMethod;
 $('posCash').value='';
 result('');
 paymentFields();
 if(foreignMethods.has(selectedMethod)&&(optionsLocation!==locationId()||optionsError))void refreshMethods();
 if(fxCash()&&!switchingPayment)void refreshFxQuote();
 void refreshBankQuote(selectedMethod);
 syncCustomerScreen();
};
$('posCash').oninput=()=>{paymentFields();syncCustomerScreen();};
$('posSearch').oninput=()=>{
 counterCategory='all';
 $('counterContent').scrollTop=0;
 menu();
};
counterCategoryButtons.onclick=event=>{
 const button=event.target.closest('[data-pos-category]');
 if(!button)return;
 counterCategory=button.dataset.posCategory;
 $('counterContent').scrollTop=0;
 menu();
};
$('posLocation').onchange=()=>{
 if(eggDialog.open)eggDialog.close();
 if($('counterTablesPanel'))$('counterTablesPanel').open=false;
 $('assortmentWorkStatus').textContent='';
 syncCounterLocation();
 window.ummaCounterIssues?.location();
 counterOrdersRevision++;
 cart.clear();resetSaleService();counterOrders=[];loadedLocation='';result('');counterStatus('');
 $('pickupPairStatus').textContent='';
 renderCounterOrders();
 showPayment(null);renderCart();menu();showPair(screen());showPickupPair();
 void loadAvailability().then(()=>{menu();paymentFields();}).catch(error=>counterStatus(error.message));
 void refreshCounterOrders();
};
function changeQuantity(id,delta,plannedProductId,eggConfiguration){
 if(busy)return;
 const current=cart.get(id);
 const currentProducts=new Map(available().map(product=>[product.id,product]));
 const egg=current?.product.eggExtraCount?current.product:eggConfiguration;
 const base=currentProducts.get(plannedProductId||egg?.productId||current?.product.productId||id);
 const plannedRevision=current?.product.preorderRevision||(plannedProductId&&base?.planRevision);
 if(plannedProductId||plannedRevision){
  const quantity=(current?.quantity||0)+delta;
  if(delta>0&&(!hasPlannedBatch(base)||base.planRevision!==plannedRevision||quantity>Math.min(99,base.plannedAvailable)))return;
  if(delta>0&&!cart.size&&payOrder)showPayment(null);
  if(quantity<=0)cart.delete(id);
  else cart.set(id,{product:current?.product||{...base,productId:base.id,preorderRevision:plannedRevision},quantity});
  renderCart();
  return;
 }
 const price=current?.product.comboSelection
   ? window.ummaCafeCombo.quote(base?.comboConfiguration,current.product.comboSelection) : null;
 const product=egg?window.ummaCafeCombo.eggServing(base,egg.eggExtraCount):
   current?.product.comboSelection?{...current.product,...price,available:price?.available||0}:base;
 const quantity=(current?.quantity||0)+delta;
 if(delta>0&&quantity>Math.min(99,readyLimit(product,currentProducts)))return;
 if(delta>0&&!cart.size&&payOrder)showPayment(null);
 if(quantity<=0)cart.delete(id);
 else cart.set(id,{product:current?.product.comboSelection?product:current?.product||product,quantity});
 renderCart();
}
function posComboView(action){
 return {name:counterProductName,
  number:value=>new Intl.NumberFormat('ru',{maximumFractionDigits:3}).format(value),
  t:(text,params={})=>text.replace('{amount}',params.amount||''),escape:esc,money:counterMenuMoney.format,action,customer:true,
  photo:option=>option.photoUrl?counterPhoto({image_url:option.photoUrl}):
   option.portions===1&&!option.hidePhoto?counterPhoto(products.find(product=>product.id===option.productId)||{}):''};
}
const posComboDrafts=new Map();
let posDishSync;
const posDishDialog=$('posDishDialog');
const posDishBody=$('posDishBody');
posDishDialog.addEventListener('close',()=>{if(!posDishDialog.open)posDishSync=null;});
function showPosDish(product,oldId,onAdd){
 if(busy||posDishDialog.open)return;
 const combo=window.ummaCafeCombo;
 const currentProducts=new Map(available().map(item=>[item.id,item]));
 const productId=product.productId||product.id;
 const base=currentProducts.get(productId);
 if(!base)return;
 const eggVariant=[...currentProducts.values()].find(item=>item.variantOf===productId);
 const photo=counterPhoto(base), portion=counterPortion(base), description=counterDescription(base);
 $('posDishTitle').textContent=counterProductName(base);
 posDishBody.innerHTML=(photo?'<img class="dish-detail-photo" src="'+esc(photo)+'" alt="">':'')+
  (base.comboConfiguration?'':'<div class="dish-detail-facts"><strong>'+counterMenuMoney.format(base.price_vnd)+'</strong>'+
   (portion?'<span>'+esc(portion)+'</span>':'')+'</div>')+
  (description?'<p class="dish-detail-description">'+esc(description)+'</p>':'')+
  '<div class="dish-detail-order">'+(base.comboConfiguration?
   '<div class="storefront-combo-configurator"></div>':
   stockLabel(base)+(eggVariant?'<div class="storefront-combo-stepper" id="posEggPortions"><span>Количество порций</span><button type="button" data-egg-portion="-1" aria-label="−">−</button><output>1</output><button type="button" data-egg-portion="1" aria-label="+">+</button></div><div id="posEggOptions"></div>':'')+
   '<button type="button" class="dish-detail-submit" data-pos-dish-submit>В корзину</button>'+(onAdd?'':posPreorderButton(base)))+'</div>';
 posDishSync=null;
 if(base.comboConfiguration){
  const fields=posDishBody.querySelector('.storefront-combo-configurator');
  const draftKey=locationId()+':'+productId;
  const previous=product.comboSelection||posComboDrafts.get(draftKey);
  const config=combo.menuConfiguration(base.comboConfiguration,previous);
  const view=posComboView(onAdd?'Добавить в заказ':oldId?'Сохранить':null);
  if(!oldId)view.onSelection=draft=>posComboDrafts.set(draftKey,draft);
  combo.mount(fields,config,combo.restoreSelection(config,previous),view,(selection,displayPrice)=>{
    const latest=available().find(item=>item.id===productId);
    const price=combo.quote(latest?.comboConfiguration,selection);
    const id=combo.lineKey(productId,selection);
    const quantity=onAdd?1:(oldId===id?0:cart.get(id)?.quantity||0)+(oldId?cart.get(oldId)?.quantity||0:1);
    if(busy||!price||!quantity||quantity>price.available||price.price_vnd!==displayPrice.price_vnd){
     fields.querySelector('[data-combo-price]').textContent='Проверьте цену и наличие компонентов. Откройте комбо заново.';
     return;
    }
    if(onAdd){
     posDishDialog.close();
     onAdd({...latest,...price,productId,comboSelection:selection},quantity);
     return;
    }
    if(oldId)cart.delete(oldId);
    if(!cart.size&&payOrder)showPayment(null);
    cart.set(id,{product:{...latest,...price,productId,comboSelection:selection},quantity});
    posDishDialog.close();
    renderCart();
   });
 }else{
  const submit=posDishBody.querySelector('[data-pos-dish-submit]');
  const price=posDishBody.querySelector('.dish-detail-facts strong');
  let serving=base, latestProducts=currentProducts, portions=1;
  const sync=choice=>{
   serving=choice;
   const total=counterMenuMoney.format((choice?.price_vnd??0)*portions);
   price.textContent=total;
   submit.textContent=(onAdd?'Добавить в заказ':'В корзину')+' · '+total;
   submit.disabled=busy||!choice||(onAdd?0:cart.get(choice.id)?.quantity||0)+portions>
    Math.min(99,onAdd?choice.available:readyLimit(choice,latestProducts));
  };
  if(eggVariant){
   const portionControls=$('posEggPortions');
   const eggs=combo.mountEggExtras($('posEggOptions'),{
    caption:'Дополнительное яйцо',
    surchargeVnd:eggVariant.price_vnd-base.price_vnd
   },posComboView(),null,()=>{
     const current=latestProducts.get(productId);
     const extra=latestProducts.get(eggVariant.id);
     const free=current?.eggUnitsPerPortion?Math.max(0,eggsRemaining(current)):0;
     const limit=current?.eggUnitsPerPortion?Math.min(99,Math.floor(free/current.eggUnitsPerPortion)):1;
     portions=Math.max(1,Math.min(portions,limit));
     portionControls.querySelector("output").value=String(portions);
     portionControls.querySelector('[data-egg-portion="-1"]').disabled=busy||portions<=1;
     portionControls.querySelector('[data-egg-portion="1"]').disabled=busy||portions>=limit;
     const max=!current||!extra?0:current.eggUnitsPerPortion?
      Math.max(0,Math.floor(free/portions)-current.eggUnitsPerPortion):
      Number((cart.get(extra.id)?.quantity||0)<readyLimit(extra,latestProducts));
     return {max,locked:busy};
    },extras=>{
     const current=latestProducts.get(productId);
     sync(extras&&current?.eggUnitsPerPortion?combo.eggServing(current,extras):
      latestProducts.get(extras?eggVariant.id:productId));
    });
   portionControls.onclick=event=>{const button=event.target.closest("[data-egg-portion]");if(button&&!button.disabled){portions+=Number(button.dataset.eggPortion);eggs.sync();}};
   posDishSync=items=>{latestProducts=items;eggs.sync();};
  }else{
   posDishSync=items=>{latestProducts=items;sync(items.get(productId));};
   sync(base);
  }
  submit.onclick=()=>{
   if(!serving||submit.disabled)return;
   if(onAdd){posDishDialog.close();onAdd(serving,portions);return;}
   const {id,eggExtraCount}=serving;
   const before=cart.get(id)?.quantity||0;
   changeQuantity(id,portions,null,eggExtraCount?serving:null);
   if((cart.get(id)?.quantity||0)>before)posDishDialog.close();
  };
 }
 posDishDialog.showModal();
}
const counterEdit=$('counterOrderEdit');
const editForm=$('counterOrderEditForm');
const editFields=$('counterOrderEditFields');
const editStatus=$('counterOrderEditStatus');
const editProduct=$('counterOrderEditProduct');
const editSave=$('counterOrderEditSave');
const editReload=$('counterOrderEditReload');
let editDraft=null, editSaving=false;

function updateCounterEditTotal(){
 const draft=editDraft;
 const rows=draft.rows.filter(row=>!row.removed);
 const subtotal=rows.reduce((total,row)=>total+(row.quantity||0)*row.unit_price_vnd,0);
 const empty=rows.length===0;
 const emptyHint=$('counterOrderEditEmpty');
 emptyHint.hidden=!empty||!draft.revision;
 emptyHint.textContent=empty?(tableNumber(draft.order)?'После отмены заказа столик освободится.':'После отмены заказ исчезнет из активных.'):'';
 $('counterOrderEditTotal').textContent=money(empty?0:Math.max(0,subtotal+Number(draft.deliveryFee||0)-Number(draft.discount||0)));
 editSave.textContent=empty?'Отменить заказ':draft.additionsOnly?'Добавить в заказ':'Сохранить';
 editSave.disabled=editSaving||!draft.revision||
  rows.some(row=>!Number.isInteger(row.quantity)||row.quantity<1||row.quantity>99)||
  !draft.rows.some(row=>row.removed||!row.id||row.quantity!==row.originalQuantity);
}
function renderCounterEdit(){
 const rows=editDraft.rows;
 $('counterOrderEditLines').innerHTML=rows.map((row,index)=>{
  if(row.removed)return '';
  const name=row.product_name_ru;
  const details=row.combo_components?.length||row.preorder_ready_at?itemsMarkup([{...row,quantity:row.originalQuantity??row.quantity}]):'';
  return '<div class="counter-edit-line"><div><strong>'+esc(name)+'</strong><small>'+money(row.unit_price_vnd)+'</small>'+details+
   (editDraft.additionsOnly&&row.id?'</div><span>× '+esc(row.quantity)+'</span>':'</div><input type="number" min="1" max="99" step="1" inputmode="numeric" aria-label="'+esc('Количество · '+name)+
   '" data-edit-quantity="'+index+'" value="'+esc(row.quantity)+'"><button type="button" data-edit-remove="'+index+
   '" aria-label="'+esc('Убрать · '+name)+'">Убрать</button>')+'</div>';
 }).join('');
 updateCounterEditTotal();
}
function updateCounterEditPicker(){
 const entries=available().filter(product=>!product.variantOf&&(product.available>0||product.comboConfiguration))
  .sort((a,b)=>counterNameOrder.compare(counterProductName(a),counterProductName(b)));
 editProduct.replaceChildren(new Option('Выберите блюдо',''),...entries.map(product=>
  new Option(counterProductName(product)+' · '+money(product.price_vnd),product.id)));
 $('counterOrderEditAdd').disabled=true;
}
async function loadCounterEdit(order,additionsOnly=false){
 const draft={order,rows:[],revision:null,additionsOnly};
 editDraft=draft;
 editFields.hidden=true;
 editSave.disabled=true;
 editReload.hidden=true;
 editStatus.textContent='Загружаем состав заказа…';
 try{
  const data=await api('load',{orderId:order.id},'cafe-counter-edit');
  if(editDraft!==draft||!counterEdit.open)return;
  Object.assign(draft,{revision:data.revision,deliveryFee:data.deliveryFee,discount:data.discount,
   rows:data.lines.map(row=>({...row,originalQuantity:Number(row.quantity),quantity:Number(row.quantity)}))});
  updateCounterEditPicker();
  renderCounterEdit();
  editFields.hidden=false;
  editStatus.textContent='';
 }catch(error){
  if(editDraft!==draft||!counterEdit.open)return;
  editStatus.textContent=error.message;
  editReload.hidden=error.status===403;
 }
}
async function openCounterEdit(order,additionsOnly=false){
 if(busy||!(additionsOnly?canAddCounterPaymentOrder(order):canEditCounterOrder(order))||counterEdit.open)return;
 $('counterOrderEditTitle').textContent=(additionsOnly?'Добавить товар · Заказ №':'Изменить заказ №')+order.order_number;
 counterEdit.showModal();
 await loadCounterEdit(order,additionsOnly);
}
editProduct.onchange=()=>{$('counterOrderEditAdd').disabled=!editProduct.value;};
$('counterOrderEditAdd').onclick=()=>{
 const product=available().find(item=>item.id===editProduct.value);
 if(!product||editSaving)return;
 showPosDish(product,null,(selected,quantity)=>{
  editDraft.rows.push({product_name_ru:counterProductName(selected),unit_price_vnd:selected.price_vnd,
   combo_components:selected.comboComponents,quantity,productId:selected.productId||selected.id,
   comboSelection:selected.eggExtraCount?{extraEggs:selected.eggExtraCount}:selected.comboSelection});
  editProduct.value='';
  $('counterOrderEditAdd').disabled=true;
  renderCounterEdit();
 });
};
$('counterOrderEditLines').oninput=event=>{
 const index=event.target.dataset.editQuantity;
 if(index===undefined)return;
 editDraft.rows[index].quantity=event.target.valueAsNumber;
 updateCounterEditTotal();
};
$('counterOrderEditLines').onclick=event=>{
 const button=event.target.closest('[data-edit-remove]');
 if(!button)return;
 const row=editDraft.rows[button.dataset.editRemove];
 if(row.id)row.removed=true;
 else editDraft.rows.splice(Number(button.dataset.editRemove),1);
 renderCounterEdit();
 (editFields.querySelector('[data-edit-remove]')||editProduct).focus();
};
$('counterOrderEditCancel').onclick=()=>{if(!editSaving)counterEdit.close();};
counterEdit.addEventListener('cancel',event=>{if(editSaving)event.preventDefault();});
editReload.onclick=()=>{if(!editSaving&&editDraft)void loadCounterEdit(editDraft.order,editDraft.additionsOnly);};
editForm.onsubmit=async event=>{
 event.preventDefault();
 if(editSave.disabled||editSaving||busy)return;
 const {order,rows,revision,additionsOnly}=editDraft;
 const changes=rows.filter(row=>row.id&&(row.removed||row.quantity!==row.originalQuantity))
  .map(row=>({lineId:row.id,quantity:row.removed?0:row.quantity}));
 const additions=rows.filter(row=>!row.id).map(row=>({productId:row.productId,quantity:row.quantity,
  comboSelection:row.comboSelection,expectedUnitPriceVnd:row.unit_price_vnd}));
 if(additionsOnly&&order.payment_method!=='cash'){
  const message=order.payment_method==='bank_transfer'
   ?'Убедитесь, что перевод ещё не поступил. После добавления выберите способ оплаты заново.'
   :'Убедитесь, что клиент ещё не оплатил прежний QR. После добавления используйте новый QR.';
  if(!window.confirm(message))return;
  for(const line of additions)line.paymentNotReceived=true;
 }
 editSaving=true;
 editFields.disabled=true;
 $('counterOrderEditCancel').disabled=true;
 editReload.hidden=true;
 editStatus.textContent=rows.every(row=>row.removed)?'Отменяем заказ…':'Сохраняем заказ…';
 updateCounterEditTotal();
 try{
  const saved=await api('save',{orderId:order.id,revision,changes,additions},'cafe-counter-edit');
  counterEdit.close();
  const cancelled=saved.status==='cancelled';
  const message='Заказ №'+order.order_number+(cancelled?' отменён':' изменён · '+money(saved.totalVnd));
  if(cancelled){
   const listed=counterOrders.find(item=>item.id===order.id);
   if(listed)Object.assign(listed,{status:'cancelled',total_vnd:0,cafe_order_items:[]});
   if(tableBillId===order.id)tableBillId=null;
   if(payOrder?.id===order.id){
    $('posCash').value='';
    result('');
    showPayment(null);
   }
   if(counterView==='payment')setCounterView(paymentFrom,{refresh:false});
   paymentFields();
   renderCounterOrders();
  }
  if(counterView==='payment'){
   $('posCash').value='';
   $('counterPaymentVerified').checked=false;
   $('counterPaymentReference').value='';
   $('posConfirmQr').disabled=true;
   if(order.payment_method!=='cash'){
    $('posQr').replaceChildren();
    $('counterBankDetails').hidden=true;
    $('posConfirmQr').hidden=true;
   }
   result(message);
   // Refresh the live amount before payment can be accepted again.
   counterEditPaymentReload=order.id;
   paymentFields();
  }else if(counterView==='sale')tableStatus(message);
  else counterStatus(message);
  await refreshCounterOrders({afterMutation:true});
  document.dispatchEvent(new Event('umma:stock-changed'));
 }catch(error){
  editStatus.textContent=error.message;
  editReload.hidden=error.status!==409;
 }finally{
  editSaving=false;
  editFields.disabled=false;
  $('counterOrderEditCancel').disabled=false;
  updateCounterEditTotal();
 }
};
$('counterTableAddProducts').onclick=()=>{
 if($('counterTableAddProducts').disabled)return;
 void openCounterEdit(openTableBill(saleTable),true);
};
$('counterTableEdit').onclick=()=>{void openCounterEdit(openTableBill(saleTable));};
function syncPaymentChat(){
 const button=$('counterPaymentChat');
 if(!button)return;
 const order=counterOrders.find(item=>item.id===payOrder?.id);
 button.hidden=!order||order.created_via!=='customer'||$('counterMessagesTab').hidden;
 if(!button.hidden)button.dataset.orderChat=order.id;
 else delete button.dataset.orderChat;
}
document.addEventListener('click',event=>{
 const button=event.target.closest('[data-order-chat]');
 if(!button||button.hidden||button.disabled||busy||$('counterMessagesTab').hidden)return;
 const orderId=button.dataset.orderChat;
 if(!orderId)return;
 event.preventDefault();
 if(currentTab==='pos')setCounterView('messages',{orderId});
 else tab('messages',null,null,orderId);
});
$('counterPaymentEdit').onclick=()=>{void openCounterEdit(counterOrders.find(item=>item.id===payOrder?.id),true);};

function addPosPreorder(id){
 changeQuantity(plannedLineId(id),1,id);
}
posDishBody.addEventListener('click',event=>{
 const button=event.target.closest('[data-pos-preorder]');
 if(!button)return;
 const id=button.dataset.posPreorder;
 const before=cart.get(plannedLineId(id))?.quantity||0;
 addPosPreorder(id);
 if((cart.get(plannedLineId(id))?.quantity||0)>before)posDishDialog.close();
});
$('posProducts').onclick=event=>{
 const card=event.target.closest('[data-pos-product]');
 if(!card)return;
 const button=event.target.closest('button');
 if(button?.dataset.posPreorder)return addPosPreorder(button.dataset.posPreorder);
 if(button?.dataset.posRemove)return changeQuantity(button.dataset.posRemove,-1);
 const product=available().find(item=>item.id===card.dataset.posProduct);
 if(!product)return;
 if(button?.dataset.posAdd&&!button.hasAttribute('aria-haspopup'))changeQuantity(product.id,1);
 else showPosDish(product);
};
$('posCart').onclick=event=>{
 const edit=event.target.closest('[data-pos-combo-edit]');
 if(edit){
   const line=cart.get(edit.dataset.posComboEdit);
   if(line)showPosDish(line.product,edit.dataset.posComboEdit);
   return;
 }
 const button=event.target.closest('[data-pos-delta]');
 if(button)changeQuantity(button.dataset.id,Number(button.dataset.posDelta));
};
$('counterPaymentVerification').oninput=()=>{$('posConfirmQr').disabled=busy||!confirmationReady();};
$('posConfirmQr').onclick=async()=>{
 if(busy||!payOrder||$('posConfirmQr').hidden||!confirmationReady())return;
 const order=payOrder;
 busy=true;$('posConfirmQr').disabled=true;paymentFields();
 try{
  const settled=order.foreignPayment?await foreignApi('confirm',{
   orderId:order.id,verified:true,reference:$('counterPaymentReference').value.trim(),
   expectedMethod:order.foreignPayment.channel,expectedAmount:Number(order.foreignPayment.amount),
  }):await settlePayment(order);
  showSettledPayment(order,settled,'Оплата подтверждена.');
 }catch(error){result(error.message);}
 finally{busy=false;$('posConfirmQr').disabled=!confirmationReady();paymentFields();void refreshCounterOrders({afterMutation:true});}
};
$('posReloadQr').onclick=async()=>{
 if(busy||!payOrder)return;
 const order=payOrder;
 busy=true;$('posReloadQr').disabled=true;paymentFields();
 try{
  showPayment(order,await paymentDetails(order));
  result('');
 }catch(error){result(error.message);}
 finally{busy=false;$('posReloadQr').disabled=false;paymentFields();void refreshCounterOrders();}
};
$('posShowScreen').onclick=()=>displayOrder(payOrder?.id).then(()=>result('Заказ на клиентском экране.')).catch(error=>result(error.message));
const screenControls=['screenPair','screenUnpair','screenLayout','screenLanguageSetting'];
let screenActionPending=false;
async function changeScreen(action,status=$('screenPairState')){
 const location=locationId(),key=screenKey(),client=screen();
 if(!location||screenActionPending)return;
 screenActionPending=true;
 screenControls.forEach(id=>{$(id).disabled=true;});
 status.textContent='';
 try{
  await action({location,key,client});
 }catch(error){
  if(screenKey()===key)status.textContent=error.message;
 }finally{
  screenActionPending=false;
  screenControls.forEach(id=>{$(id).disabled=false;});
 }
}
$('counterDisplayOpen').onclick=()=>{if($('counterSettings'))$('counterSettings').open=false;$('counterDisplayDialog').showModal();};
const counterSettings=$('counterSettings');
if(counterSettings){
 document.addEventListener('click',event=>{if(counterSettings.open&&!counterSettings.contains(event.target))counterSettings.open=false;});
 counterSettings.addEventListener('keydown',event=>{if(event.key==='Escape'&&counterSettings.open){event.preventDefault();counterSettings.open=false;counterSettings.querySelector('summary').focus();}});
}
$('screenPair').onclick=()=>changeScreen(async({location,key,client})=>{
 if(client)return;
 const layout=$('screenLayout').value,language=$('screenLanguageSetting').value;
 const data=await api('screenCreate',{locationId:location,layout,language});
 const value={id:data.id,token:data.screenToken,layout,language};
 localStorage.setItem(key,JSON.stringify(value));
 if(screenKey()!==key)return;
 showPair(value);
 syncCustomerScreen(true);
 if(payOrder?.paymentMethod==='qr'&&payOrder.paymentStatus==='pending'&&!closedOrder(payOrder))$('posShowScreen').hidden=false;
});
function setScreenSetting(name,field,status){
 const value=field.value;
 status.textContent='';
 if(!screen())return;
 return changeScreen(async({key,client})=>{
  const setting={layout:client.layout||'auto',[name]:value};
  try{
   await api('screenSettings',{screenId:client.id,...setting});
   localStorage.setItem(key,JSON.stringify({...client,...setting}));
  }catch(error){
   if(screenKey()===key)field.value=client[name]||(name==='language'?'ru':'auto');
   throw error;
  }
 },status);
}
$('screenLayout').onchange=()=>setScreenSetting('layout',$('screenLayout'),$('screenPairState'));
$('screenLanguageSetting').onchange=()=>setScreenSetting('language',$('screenLanguageSetting'),$('screenLanguageError'));
$('screenUnpair').onclick=()=>changeScreen(async({key,client})=>{
 if(!client)return;
 await api('screenRevoke',{screenId:client.id});
 localStorage.removeItem(key);
 publishedScreens.delete(client.id);
 if(screenKey()!==key)return;
 const language=$('screenLanguageSetting').value;
 showPair(null);
 $('screenLanguageSetting').value=language;
 $('posShowScreen').hidden=true;
 $('screenPairState').textContent='Табло отключено.';
});
const pickupBoardKey=()=> 'umma:pickup-screen:'+auth.actorId()+':'+locationId();
function pickupBoardToken(){
 try{return localStorage.getItem(pickupBoardKey())||'';}catch{return '';}
}
function showPickupPair(){
 const token=pickupBoardToken();
 const link=$('pickupPairLink'),qr=$('pickupPairQr');
 $('pickupPair').hidden=Boolean(token);
 $('pickupUnpair').hidden=!token;
 link.hidden=!token;
 qr.replaceChildren();
 link.removeAttribute('href');
 if(!token)return;
 const url=new URL('pickup-board.html',location.href);
 url.hash=new URLSearchParams({screen:token});
 link.href=url.href;
 drawQr(qr,url.href);
}
async function changePickupPair(action){
 const location=locationId(),key=pickupBoardKey(),token=pickupBoardToken();
 if(!location)return;
 const status=$('pickupPairStatus'),pair=$('pickupPair'),unpair=$('pickupUnpair');
 if(pair.disabled)return;
 pair.disabled=unpair.disabled=true;
 status.textContent='';
 try{
  const data=await api(action,{locationId:location,...(action==='revoke'?{token}:{})},'cafe-pickup-board');
  if(action==='pair')localStorage.setItem(key,data.token);
  else localStorage.removeItem(key);
  if(pickupBoardKey()===key)showPickupPair();
 }catch(error){
  if(pickupBoardKey()===key)status.textContent=error.message;
 }finally{pair.disabled=unpair.disabled=false;}
}
$('pickupPair').onclick=()=>void changePickupPair('pair');
$('pickupUnpair').onclick=()=>void changePickupPair('revoke');
$('counterOrderSearch').oninput=renderCounterOrders;
$('counterOrderFilter').onchange=renderCounterOrders;
$('counterOrderType').onchange=renderCounterOrders;
$('counterOrderList').onclick=counterOrderAction;
$('counterRefreshOrders').onclick=async()=>{
 const button=$('counterRefreshOrders');
 button.disabled=true;
 try{await refreshCounterOrders();}
 finally{button.disabled=false;}
};
document.querySelector('.counter-queues').onclick=event=>{
 const button=event.target.closest('[data-counter-filter]');
 if(!button||busy)return;
 $('counterOrderSearch').value='';
 $('counterOrderType').value='';
 $('counterOrderFilter').value=button.dataset.counterFilter;
 renderCounterOrders();
 $('counterContent').scrollTop=0;
};
$('counterReadyOpen').onclick=()=>{
 if(busy)return;
 $('counterOrderSearch').value='';
 $('counterOrderType').value='';
 $('counterOrderFilter').value='ready';
 setCounterView('orders');
 $('counterOrdersHeading').focus({preventScroll:true});
};
$('posService').onclick=event=>{
 const button=event.target.closest('[data-pos-service]');
 if(!button||busy)return;
 if(button.dataset.posService==='dine_in'){
  chooseTable(saleTable);
  $('counterTableGrid').querySelector('button:not([disabled])')?.focus();
  return;
 }
 saleService=button.dataset.posService;
 if($('counterTablesPanel'))$('counterTablesPanel').open=false;
 saleTable=null;
 tableBillId=null;
 tableStatus('');
 paymentFields();
};
$('counterTableGrid').onclick=event=>{
 const button=event.target.closest('[data-counter-table]');
 if(button&&!busy)chooseTable(Number(button.dataset.counterTable));
};
$('counterTablePay').onclick=()=>{
 const bill=openTableBill(saleTable);
 if($('counterTablePay').disabled||!bill)return;
 if(cart.size&&bill.payment_method==='cash'){tableStatus('Сначала отправьте блюда из корзины или уберите их из неё.');return;}
 void applyCounterOrderAction(bill,'pay');
};
$('posDeliveryFields').oninput=paymentFields;
$('posDeliveryMap').onclick=()=>{
 if(busy)return;
 const cafe=cafeLocations.find(location=>location.id===locationId());
 const status=$('posDeliveryMapStatus');
 if(!Array.isArray(cafe?.delivery_zone)){
  status.textContent='Для этого кафе зона доставки недоступна.';
  return;
 }
 if(!window.ummaDeliveryLocation){
  status.textContent='Карта не загрузилась. Обновите страницу.';
  return;
 }
 window.ummaDeliveryLocation.chooseForLocation(cafe,point=>{
  saleDeliveryPoint=point;
  status.textContent='Точка доставки отмечена';
  $('posDeliveryMap').textContent='Изменить точку на карте';
  paymentFields();
 },$('posDeliveryMap'),{point:saleDeliveryPoint});
};
function returnToCounterOrder({refresh=true}={}){
 const order=payOrder;
 const filter=$('counterOrderFilter');
 if(filter.value==='payment'&&order?.paymentStatus!=='pending')filter.value='active';
 if(order&&closedOrder(order))filter.value='closed';
 setCounterView('orders',{refresh});
 const card=order&&Array.from($('counterOrderList').children).find(card=>card.dataset.counterOrder===order.id);
 if(card){
  card.scrollIntoView?.({block:'nearest'});
  card.querySelector('summary').focus({preventScroll:true});
 }else $('counterOrdersHeading').focus({preventScroll:true});
}
function openPaidCounterSale({refresh=false}={}){
 $('counterOrderSearch').value='';
 $('counterOrderType').value='';
 $('counterOrderFilter').value='active';
 returnToCounterOrder({refresh});
}
$('counterPaymentBack').onclick=()=>{
 if(busy)return;
 if(paymentFrom==='orders')returnToCounterOrder();
 else if(payOrder?.paymentStatus==='paid')openPaidCounterSale({refresh:true});
 else setCounterView('sale');
};
$('counterCheckout').onclick=()=>{
 if(busy||$('counterCheckout').disabled)return;
 if(saleService==='dine_in'&&saleTable!==null){void sendTableOrder();return;}
 if(cart.size){result('');if(payOrder)showPayment(null);}
 setCounterView('payment');
};
$('counterAddProducts').onclick=()=>{
 if(busy||payOrder)return;
 setCounterView('sale');
 openCounterCatalog();
};
$('counterNewSale').onclick=()=>{setCounterView('sale',{draft:true});syncCustomerScreen(true);};
document.querySelectorAll('[data-counter-view]').forEach(button=>{
 button.onclick=()=>{
  if(busy)return;
  const view=button.dataset.counterView;
  if(view==='orders'){
   if(counterView==='payment'&&paymentFrom==='orders'){returnToCounterOrder();return;}
   if(counterView==='payment'&&payOrder?.paymentStatus==='paid'){openPaidCounterSale({refresh:true});return;}
   $('counterOrderSearch').value='';
   $('counterOrderType').value='';
   $('counterOrderFilter').value='active';
  }else if(!$('counterStatus').dataset.offline)counterStatus('');
  setCounterView(view);
 };
});
let staffLoading;
function filterStaff(){
 const query=$('webStaffSearch').value.trim().toLocaleLowerCase('ru');
 const cards=[...$('webStaffList').querySelectorAll('.staff-account')];
 for(const card of cards)card.hidden=!card.querySelector('.staff-access-copy').textContent.toLocaleLowerCase('ru').includes(query);
 $('webStaffNoMatch').hidden=!cards.length||cards.some(card=>!card.hidden);
}
$('webStaffSearch').oninput=filterStaff;
const roleNames={kitchen_cashier:'Кассир-кухня',kitchen:'Кухня',cashier:'Кассир',courier:'Курьер',manager:'Менеджер'};
const accessNames={active:'Подключён · вход создан',invited:'Ожидает регистрации по приглашению',expired:'Приглашение истекло',not_created:'Веб-доступ ещё не создан',disabled:'Доступ отключён'};
async function managerRoster() {
 const {employees} = await api('managerRoster');
 const root = $('webStaffList');
 const cards = employees.map(employee => {
  const card = document.createElement('article');
  card.className = 'staff-account';
  const copy = document.createElement('div');
  copy.className = 'staff-access-copy';
  const name = document.createElement('strong');
  name.textContent = employee.name;
  const roles = document.createElement('p');
  roles.textContent = employee.assignments.map(assignment => [
   assignment.staff_role === 'waiter' ? 'Официант' : roleNames[assignment.staff_role] || assignment.staff_role,
   assignment.locationName,
   assignment.can_accept_payments ? 'Принимает оплату' : ''
  ].filter(Boolean).join(' · ')).join(', ');
  const status = document.createElement('small');
  status.textContent = employee.active ? 'Учётная запись активна' : 'Доступ отключён';
  copy.append(name, roles, status);
  card.append(copy);
  return card;
 });
 root.replaceChildren(...cards);
 $('webStaffStatus').textContent = cards.length ? 'Сотрудников в списке: '+cards.length : 'В этом кафе пока нет сотрудников.';
 filterStaff();
}
function staffList(){
 if(staffLoading)return staffLoading;
 staffLoading=(async()=>{if(me.user.role!=='super_admin')return managerRoster();const d=await api('staffList'),employees=d.employees||d.accounts.map(a=>({...a,name:a.login,status:a.active?'active':'disabled',assignments:[]}));$('webStaffList').innerHTML=employees.map(a=>'<article class="staff-account" data-staff-status="'+esc(a.status)+'">'+expiredInviteButton(a)+'<div class="staff-access-copy"><strong>'+esc(a.name)+'</strong><p>'+esc(a.assignments.map(s=>(roleNames[s.staff_role==='kitchen'&&s.can_accept_payments?'kitchen_cashier':s.staff_role]||s.staff_role)+' · '+s.locationName).join('; ')||'Веб-доступ')+'</p><p class="staff-access-state">'+esc(accessNames[a.status])+'</p>'+(a.login?'<small>Логин: '+esc(a.login)+'</small>':'<small>Сотрудник должен открыть приглашение на своём телефоне и задать логин и пароль.</small>')+'</div>'+a.assignments.map(s=>'<div class="staff-role-editor"><label>Роль · '+esc(s.locationName)+'<select data-staff-role-select="'+a.actor_id+'" data-location="'+esc(s.location_id)+'">'+Object.entries(roleNames).map(([value,label])=>'<option value="'+value+'"'+(value===(s.staff_role==='kitchen'&&s.can_accept_payments?'kitchen_cashier':s.staff_role)?' selected':'')+'>'+label+'</option>').join('')+'</select></label><button type="button" data-save-staff-role="'+a.actor_id+'" data-location="'+esc(s.location_id)+'">Сохранить роль</button></div>').join('')+(['invited','expired','not_created'].includes(a.status)?'<button type="button" data-reinvite-staff="'+a.actor_id+'" data-staff-name="'+esc(a.name)+'">Получить ссылку приглашения</button>':a.status==='active'&&Number(a.actor_id)!==auth.actorId()?'<button type="button" data-disable-staff="'+a.actor_id+'">Отключить</button>':'')+'</article>').join('')||'<p>Сотрудников пока нет. Создайте приглашение выше.</p>';filterStaff();$('webStaffStatus').textContent='Сотрудников в списке: '+employees.length;
 })().finally(()=>{staffLoading=null;});
 return staffLoading;
}
function expiredInviteButton(employee){
 if(employee.status!=='expired'||!employee.inviteExpiresAt)return '';
 return '<button type="button" class="staff-dismiss-expired" data-dismiss-expired-invite="'+esc(employee.actor_id)+'" data-invite-expires="'+esc(employee.inviteExpiresAt)+'" aria-label="Убрать истёкшее приглашение — '+esc(employee.name)+'" title="Убрать истёкшее приглашение"><span aria-hidden="true">×</span></button>';
}
function showInvite(token,name){$('webInvitePanel').open=true;const url=new URL('staff.html',location.href);url.hash=new URLSearchParams({invite:token});$('webInviteLink').href=url.href;$('webInviteLink').textContent='Открыть приглашение для '+name;$('webInviteLink').hidden=false;$('webInviteCopy').hidden=false;$('webInviteResult').textContent='Передайте ссылку сотруднику: он открывает её на своём телефоне и создаёт логин и пароль. Для проверки на вашем телефоне откройте ссылку в режиме «Инкогнито», чтобы сохранить вход владельца. Ссылка действует 48 часов и используется один раз.';}
$('webStaffList').onclick=async e=>{const b=e.target.closest('[data-disable-staff],[data-reinvite-staff],[data-save-staff-role],[data-dismiss-expired-invite]');if(!b)return;b.disabled=true;try{if(b.dataset.dismissExpiredInvite){await api('staffDismissExpiredInvite',{actorId:Number(b.dataset.dismissExpiredInvite),inviteExpiresAt:b.dataset.inviteExpires});await staffLoading?.catch(()=>{});}else if(b.dataset.saveStaffRole){const select=[...$('webStaffList').querySelectorAll('[data-staff-role-select]')].find(s=>s.dataset.staffRoleSelect===b.dataset.saveStaffRole&&s.dataset.location===b.dataset.location);await api('staffRoleUpdate',{actorId:Number(b.dataset.saveStaffRole),locationId:b.dataset.location,role:select.value});}else if(b.dataset.reinviteStaff){const d=await api('inviteExisting',{actorId:Number(b.dataset.reinviteStaff)});showInvite(d.invite,b.dataset.staffName);$('webInviteResult').scrollIntoView({behavior:'smooth',block:'center'});}else await api('staffDisable',{actorId:Number(b.dataset.disableStaff)});await staffList();}catch(err){$('webStaffStatus').textContent=err.message;b.disabled=false;}};
$('webStaffList').onchange=e=>{if(e.target.matches('[data-staff-role-select]'))e.target.dataset.roleDirty='true';};
$('webStaffRefresh').onclick=()=>void staffList().catch(e=>$('webStaffStatus').textContent=e.message);
$('webInviteForm').onsubmit=async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{const d=await api('inviteStaff',{name:$('webStaffName').value,locationId:$('webStaffLocation').value,role:$('webStaffRole').value});showInvite(d.invite,$('webStaffName').value);await staffList();}catch(err){$('webInviteResult').textContent=err.message;}finally{button.disabled=false;}};
setInterval(()=>{if(me&&currentTab==='admin'&&!document.hidden&&!$('webStaffList').querySelector('[data-role-dirty]')&&!$('webStaffList').contains(document.activeElement))void staffList().catch(e=>$('webStaffStatus').textContent=e.message);},10000);
const overview = $('webOverview');
const overviewLocation = $('webOverviewLocation');
const ownerHomeScope = $('ownerHomeScope');
const ownerHomePeriod = $('ownerHomePeriod');
const homeLocations = () => ownerHomeScope.value
 ? [ownerHomeScope.value] : [...overviewLocation.options].map(option => option.value);
let ownerPage='home';
const ownerView=()=>me?.user?.role==='super_admin';
function setOwnerPage(page){
 if(!ownerView())return;
 ownerPage=page;
 overview.dataset.ownerPage=page;
 if(page!=='home')$('webOverviewStatus').textContent='';
 $('ownerHome').hidden=page!=='home';
 $('ownerMore').hidden=page!=='more';
 $('ownerDepartments').hidden=page!=='departments';
 $('ownerProduction').hidden=page!=='production';
 $('ownerCompany').hidden=page!=='company';
 $('webOverviewTitle').textContent=({home:'Главная владельца',finance:'Финансы точки',company:'Финансы UMMA GLOBAL',departments:'Отделы',production:'План кухни',more:'Все разделы',analytics:'Статистика приложения',storefront:'Настройки витрины'})[page]||'Рабочий кабинет';
 $('ownerFinanceNav').setAttribute('aria-current',String(['finance','company'].includes(page)));
 $('ownerMoreNav').setAttribute('aria-current',String(['more','analytics','storefront'].includes(page)));
 const ops=overview.querySelector('.work-overview-operations');
 ops.open=page==='storefront';
 if(page==='storefront')$('webStorefront').open=true;
 else $('webStorefront').open=false;
}
function ownerLinks(){
 for(const link of overview.querySelectorAll('[data-owner-stock-link]')){
  const url=new URL('staff.html',location.href);url.searchParams.set('work','stock');
  url.searchParams.set('section',link.dataset.ownerStockLink);
  if(overviewLocation.value)url.searchParams.set('location',overviewLocation.value);
  link.href=url.href;
 }
}
function ownerAction(action,filter){
 if(!ownerView())return;
 const fromHome=currentTab==='overview'&&ownerPage==='home';
 const fromProduction=currentTab==='overview'&&ownerPage==='production';
 const cafeId=(fromHome||fromProduction)?ownerHomeScope.value:overviewLocation.value;
 if(fromHome&&cafeId&&overviewLocation.value!==cafeId){
  overviewLocation.value=cafeId;
  ownerLinks();
 }
 if(action==='sales'||action==='profit'){
  const range=salesOverview?.homeRange();
  if(action==='sales'&&cafeId){
   salesOverview?.setRange(range);
   action='finance';
  } else {
   companyFinance?.setSelection(cafeId?'cafe:'+cafeId:'group:cafe',ownerHomePeriod.value);
   const focusProfit=action==='profit';
   tab('overview',undefined,undefined,null,'company');
   if(focusProfit)$('financeReadiness').focus({preventScroll:true});
   window.scrollTo({top:0,behavior:'instant'});
   return;
  }
 }
 if(action==='cash'){
  if(fromHome&&!cafeId&&homeLocations().length>1){
   companyFinance?.setSelection('group:cafe','today');
   tab('overview',undefined,undefined,null,'company');
   window.scrollTo({top:0,behavior:'instant'});
   return;
  }
  salesOverview?.setRange(salesOverview.homeRange('today'));
  action='finance';
  $('ownerFinanceViews').querySelector('[data-owner-finance-view=cash]').click();
 } else if(action==='finance'){
  $('ownerFinanceViews').querySelector('[data-owner-finance-view=sales]').click();
 }
 if(['finance','company','departments','production','more','analytics','storefront'].includes(action))tab('overview',undefined,undefined,null,action);
 else tab(action,cafeId,filter);
 if(action==='pos'&&currentTab==='pos')void window.ummaCounterFullscreen?.enter();
 window.scrollTo({top:0,behavior:'instant'});
}
$('ownerFinanceNav').onclick=()=>ownerAction('company');
$('ownerFinanceViews').querySelectorAll('button').forEach(button=>button.onclick=()=>{
 if(!ownerView())return;
 $('webSales').dataset.ownerFinanceView=button.dataset.ownerFinanceView;
 for(const item of $('ownerFinanceViews').querySelectorAll('button'))item.setAttribute('aria-pressed',String(item===button));
});
$('ownerMoreNav').onclick=()=>ownerAction('more');
$('ownerHomeAi').onclick=()=>{if(!ownerView())return;$('webUmmaAiOpen').click();};
overview.querySelectorAll('[data-owner-action]').forEach(button=>button.onclick=()=>ownerAction(button.dataset.ownerAction, button.dataset.ownerOrderFilter));

const salesOverview = window.ummaCafeSales?.({
 api, money, locationId: () => overviewLocation.value, homeLocations, visible: () => currentTab === 'overview' && (!ownerView() || ownerPage==='finance'),
});
const companyFinance=window.ummaCompanyFinance?.({
 api,money,visible:()=>ownerView()&&currentTab==='overview'&&ownerPage==='company',
 openCafe:(id,range)=>{
   if(!ownerView()||!Array.from(overviewLocation.options).some(o=>o.value===id))return;
   overviewLocation.value=id;ownerLinks();clearOverview();salesOverview?.clearHome();
   salesOverview?.setRange(range);
   ownerAction('finance');
 }
});
let overviewRequest, overviewHasMetrics = false;
function setOverviewCounter(field, label, hasItems) {
 field.textContent = label;
 field.closest('.work-overview-link')?.toggleAttribute('data-has-items', hasItems);
}
function clearOverview() {
 overviewHasMetrics = false;
 for (const field of overview.querySelectorAll('[data-overview],[data-owner-metric]')) {
  setOverviewCounter(field, '—', false);
 }
 $('webOverviewStock').hidden = true;
 $('ownerSoldOutHint').textContent='—';
 $('ownerProductionSoldOut').replaceChildren();
 $('ownerProductionStatus').textContent='';
 $('ownerAttentionValue').textContent='Проверяем оплаты…';
 $('ownerAttentionDetail').textContent='Очередь оплат';
 overview.querySelector('.owner-dashboard-alert').removeAttribute('data-has-items');
}
async function loadOverview(force=false) {
 if (currentTab !== 'overview' || document.hidden) return;
 if (!overviewLocation.value && !(ownerView()&&ownerPage==='company'))return;
 if(ownerView() && ownerPage==='company'){void companyFinance?.refresh(force===true);return;}
 if(!ownerView() || ownerPage==='finance')void salesOverview?.refresh();
 if(ownerView() && !['home','production'].includes(ownerPage))return;
 if(ownerView()&&ownerPage==='home')void salesOverview?.refreshHome({force:force===true});
 const owner=ownerView();
 const ids=owner?homeLocations():[overviewLocation.value];
 const key=ids.join('/');
 if (overviewRequest?.key === key) return;
 const request = {key};
 overviewRequest = request;
 const status = $('webOverviewStatus');
 if (!overviewHasMetrics) {
  status.textContent = 'Загружаем сводку…';
  if (owner) $('ownerProductionStatus').textContent='Загружаем наличие…';
 }
 $('webOverviewRefresh').disabled = true;
 try {
  const reports=await Promise.all(ids.map(locationId=>api('managerOverview',{locationId})));
  const metrics={};
  for(const report of reports){
   for(const [name,value] of Object.entries(report.metrics)){
    if(value!=null)metrics[name]=(metrics[name]??0)+value;
   }
  }
  const soldOut=reports.flatMap(report=>report.soldOut);
  if (overviewRequest !== request) return;
  for (const field of overview.querySelectorAll('[data-overview],[data-owner-metric]')) {
   const value = metrics[field.dataset.overview || field.dataset.ownerMetric];
   const label = value == null ? '—' : field.dataset.overview === 'revenue' ? money(value) : String(value);
   setOverviewCounter(field, label, Number(value) > 0);
  }
  $('webOverviewStockList').replaceChildren(...soldOut.map(name => {
   const item = document.createElement('li');
   item.textContent = name;
   return item;
  }));
  $('webOverviewStock').hidden = soldOut.length === 0;
  if(owner){
   const tracksStock=me.locations.some(location=>ids.includes(location.id)&&location.ready_stock_enabled);
   $('ownerProductionSoldOut').replaceChildren(...reports.flatMap((report,index)=>{
    const name=me.locations.find(location=>location.id===ids[index])?.name;
    return report.soldOut.map(product=>{
     const item=document.createElement('li');
     item.textContent=ids.length>1&&name?product+' · '+name:product;
     return item;
    });
   }));
   $('ownerProductionStatus').textContent=soldOut.length?'':tracksStock?'Нет позиций с подтверждённым нулевым остатком.':'По выбранным точкам учёт порций выключен.';
   $('ownerSoldOutHint').textContent=soldOut.length?'Позиций закончилось: '+soldOut.length:tracksStock?'Нет отмеченных стопов':'Проверить наличие';
   $('ownerAttentionValue').textContent=metrics.payment==null?'Оплаты недоступны':metrics.payment?'Ждут оплаты: '+metrics.payment:'Оплат не ожидается';
   overview.querySelector('.owner-dashboard-alert').toggleAttribute('data-has-items',metrics.payment>0);
  }
  overviewHasMetrics = true;
  status.textContent = '';
 } catch (error) {
  if (overviewRequest !== request) return;
  if (error.status === 401 || error.status === 403) clearOverview();
  if(owner&&!overviewHasMetrics)$('ownerAttentionValue').textContent='Оплаты недоступны';
  if(owner)$('ownerProductionStatus').textContent=overviewHasMetrics?'Наличие не обновилось. Показаны последние данные.':'Не удалось загрузить наличие.';
  status.textContent = (overviewHasMetrics ? 'Показаны последние полученные данные. ' : '') + error.message;
 } finally {
  if (overviewRequest === request) {
   overviewRequest = null;
   $('webOverviewRefresh').disabled = false;
  }
 }
}
function updateOverviewLinks() {
 overview.querySelector('[data-overview-tab="cashOrders"]').hidden =
  !me || (me.user.role !== 'super_admin' && !me.assignments?.some(a =>
   a.location_id === overviewLocation.value && a.staff_role === 'manager' && a.can_accept_payments));
}
const storefrontPanel=$('webStorefront');
if(storefrontPanel){
 const form=$('webStorefrontForm'),status=$('webStorefrontStatus'),retry=$('webStorefrontRetry');
 const fields=form.elements;
 const visibilityForm=$('webStorefrontVisibility'),comboForm=$('webComboForm');
 const comboFields=comboForm.elements,visibilityFields=visibilityForm.elements;
 const marketModeForm=$('webMarketSalesMode');
 const components=$('webComboComponents');
 const configure=$('webComboConfigEnabled');
 const configPanel=$('webComboConfig');
 let readConfiguration;
 function toggleConfiguration(){
   components.hidden=$('webComboWeight').hidden=$('webComboAddDish').hidden=configure.checked;
   components.querySelectorAll('input,select').forEach(field=>{field.disabled=configure.checked;});
   configPanel.hidden=!configure.checked;
   configPanel.querySelectorAll('input,select').forEach(field=>{field.disabled=!configure.checked;});
 }
 if(configure)configure.onchange=toggleConfiguration;
 let placements=[], visibility={}, dishes=[], combos=[], revision=0, saving=false;

 function showTotalWeight(){
  const grams=[...components.querySelectorAll('[data-combo-weight]')].reduce((sum,input)=>sum+(input.valueAsNumber||0),0);
  $('webComboWeight').textContent='Общий вес: '+new Intl.NumberFormat('ru',{maximumFractionDigits:2}).format(grams)+' г';
 }

 function addComponent(line){
  if(components.children.length>=20)return;
  const row=$('webComboComponent').content.firstElementChild.cloneNode(true);
  const select=row.querySelector('[data-combo-product]');
  const choices=line&&!dishes.some(dish=>dish.id===line.product_id)
   ?[...dishes,{id:line.product_id,name_ru:line.dish?.name_ru||'Блюдо скрыто'}]:dishes;
  select.replaceChildren(new Option('Выберите блюдо',''),...choices.map(dish=>new Option(dish.name_ru,dish.id)));
  if(line){
   select.value=line.product_id;
   row.querySelector('[data-combo-portions]').value=line.portions;
   row.querySelector('[data-combo-weight]').value=line.weight_g;
  }
  row.querySelector('[data-combo-remove]').onclick=()=>{
   if(components.children.length<=2)return;
   row.remove();
   showTotalWeight();
  };
  components.append(row);
  showTotalWeight();
 }

 function fillCombo(){
  const row=combos.find(item=>item.product_id===comboFields.comboId.value);
  const dish=row?.product;
  comboFields.nameRu.value=dish?.name_ru||'';
  comboFields.nameEn.value=dish?.name_en||'';
  comboFields.nameVi.value=dish?.name_vi||'';
  comboFields.imageUrl.value=dish?.image_url||'';
  comboFields.price.value=dish?.price_vnd??'';
  comboFields.persons.value=row?.persons??'';
  comboFields.published.checked=dish?.is_active===true;
  components.replaceChildren();
  for(const line of row?.components?.length?row.components:[null,null])addComponent(line);
  if(configure&&window.ummaCafeComboAdmin){
   configure.checked=Boolean(row?.configuration);
   readConfiguration=window.ummaCafeComboAdmin.mount(configPanel,dishes,row?.configuration);
   $('webComboCopy').hidden=!row;
   toggleConfiguration();
  }
 }

 function fillVisibility(){visibilityFields.enabled.checked=visibility[visibilityFields.section.value]===true;}

 async function saveStorefrontSettings(form,action,data){
  if(saving||!form.reportValidity())return;
  const locationId=overviewLocation.value;
  const request=++revision;
  saving=true;
  const controls=[...form.elements];
  controls.forEach(control=>control.disabled=true);
  status.textContent='Сохраняем…';
  let result;
  try{
   result=await api(action,{...data,locationId},'cafe-web-storefront');
   if(request!==revision||locationId!==overviewLocation.value)return;
  }catch(error){
   if(request===revision&&locationId===overviewLocation.value)status.textContent=error.message;
   return;
  }finally{
   saving=false;
   controls.forEach(control=>control.disabled=false);
   if(configure)toggleConfiguration();
  }
  if(result.comboId){
   await loadStorefront(result.comboId);
   if(comboForm.hidden)return;
  }
  if(locationId!==overviewLocation.value)return;
  status.textContent='Сохранено.';
  return true;
 }

 if(marketModeForm)marketModeForm.onsubmit=event=>{
  event.preventDefault();
  return saveStorefrontSettings(marketModeForm,'marketSalesMode',{
   salesEnabled:marketModeForm.elements.salesMode.value==='sale',
  });
 };

 visibilityFields.section.onchange=fillVisibility;
 visibilityForm.onsubmit=async event=>{
  event.preventDefault();
  const section=visibilityFields.section.value,enabled=visibilityFields.enabled.checked;
  if(await saveStorefrontSettings(visibilityForm,'storefrontVisibility',{section,enabled})){
   visibility[section]=enabled;
   fillVisibility();
  }
 };
 const photo=$('webComboPhoto');
 if(photo)photo.onchange=async()=>{
   const file=photo.files[0];
   if(!file)return;
   if(file.size>2097152||!['image/jpeg','image/png','image/webp'].includes(file.type)){
     status.textContent='Выберите JPG, PNG или WebP до 2 МБ.';
     return;
   }
   const locationId=overviewLocation.value, comboId=comboFields.comboId.value, capturedRevision=revision;
   photo.disabled=true;
   status.textContent='Загружаем фото…';
   try{
     const contents=await new Promise((resolve,reject)=>{
       const reader=new FileReader();
       reader.onload=()=>resolve(reader.result.split(',')[1]);
       reader.onerror=reject;
       reader.readAsDataURL(file);
     });
     const uploaded=await api('comboPhoto',{locationId,mime:file.type,contents},'cafe-web-storefront');
     if(locationId!==overviewLocation.value||comboId!==comboFields.comboId.value||capturedRevision!==revision)return;
     comboFields.imageUrl.value=uploaded.imageUrl;
     status.textContent='Фото загружено. Сохраните комбо.';
   }catch(error){
     if(capturedRevision===revision)status.textContent=error.message||'Не удалось загрузить фото.';
   }finally{photo.value='';photo.disabled=false;}
 };
 const analytics=$('webComboAnalytics');
 async function loadComboAnalytics(){
   if(!analytics?.open||analytics.hidden)return;
   const output=$('webComboAnalyticsResults'), locationId=overviewLocation.value;
   const days=Number($('webComboAnalyticsDays').value);
   output.textContent='Загружаем продажи…';
   const amount=value=>value==null?'—':money(value);
   try{
     const {analytics:data}=await api('comboAnalytics',{locationId,days},'cafe-web-storefront');
     if(locationId!==overviewLocation.value||days!==Number($('webComboAnalyticsDays').value))return;
     output.innerHTML='<p>Средний чек с комбо · '+esc(amount(data.withCombo))+
       '</p><p>Средний чек без комбо · '+esc(amount(data.withoutCombo))+'</p>'+
       (data.combos.length?'<table><thead><tr><th>Комбо</th><th>Продано</th><th>Выручка</th><th>Скидка</th><th>Себестоимость</th><th>Валовая прибыль</th></tr></thead><tbody>'+
        data.combos.map(row=>'<tr>'+[row.name,row.units,amount(row.revenue),amount(row.savings),amount(row.cost),amount(row.profit)]
          .map(value=>'<td>'+esc(value)+'</td>').join('')+'</tr>').join('')+'</tbody></table>':'<p>За этот период продаж комбо нет.</p>')+
       (data.options.length?'<h4>Выбранные варианты</h4><ul>'+data.options.map(option=>'<li>'+
         esc((data.combos.find(row=>row.product_id===option.product_id)?.name||'')+' · '+option.name+' × '+option.sets)+'</li>').join('')+'</ul>':'');
   }catch(error){if(locationId===overviewLocation.value)output.textContent=error.message;}
 }
 if(analytics){
   analytics.ontoggle=loadComboAnalytics;
   $('webComboAnalyticsDays').onchange=loadComboAnalytics;
 }
 comboFields.comboId.onchange=fillCombo;
 if($('webComboCopy'))$('webComboCopy').onclick=()=>{
   comboFields.comboId.value='';
   comboFields.published.checked=false;
   $('webComboCopy').hidden=true;
   status.textContent='Копия готова. Сохраните её как черновик.';
 };
 $('webComboAddDish').onclick=()=>addComponent();
 components.addEventListener('input',showTotalWeight);
 comboForm.onsubmit=event=>{
  event.preventDefault();
  const lines=configure?.checked?[]:[...components.children].map(row=>({
   productId:row.querySelector('[data-combo-product]').value,
   portions:row.querySelector('[data-combo-portions]').valueAsNumber,
   weightG:row.querySelector('[data-combo-weight]').valueAsNumber,
  }));
  if(new Set(lines.map(line=>line.productId)).size!==lines.length){
   status.textContent='Укажите каждое блюдо один раз и задайте нужное количество порций.';
   return;
  }
  const configuration=configure?.checked?readConfiguration():undefined;
  if(configuration?.archived)comboFields.published.checked=false;
  return saveStorefrontSettings(comboForm,'comboSave',{comboId:comboFields.comboId.value||null,combo:{
   nameRu:comboFields.nameRu.value,nameEn:comboFields.nameEn.value,nameVi:comboFields.nameVi.value,
   imageUrl:comboFields.imageUrl.value,price:comboFields.price.valueAsNumber,
   persons:comboFields.persons.valueAsNumber||null,published:comboFields.published.checked,components:lines,configuration,
  }});
 };

 function fillPlacement(){
  const row=placements.find(item=>item.product_id===fields.productId.value&&item.section===fields.section.value);
  fields.enabled.checked=row?.enabled??true;
  fields.allowPreorder.checked=row?.allow_preorder??false;
  fields.serviceDate.required=fields.section.value==='dish-day';
  fields.serviceDate.value=row?.service_date||'';
  fields.startsAt.value=row?.starts_at?.slice(0,5)||'';
  fields.endsAt.value=row?.ends_at?.slice(0,5)||'';
 }

 async function loadStorefront(selectedCombo){
  const locationId=overviewLocation.value;
  if(!locationId||!storefrontPanel.open)return;
  const request=++revision;
  form.hidden=visibilityForm.hidden=comboForm.hidden=true;
  if(marketModeForm)marketModeForm.hidden=true;
  if(analytics)analytics.hidden=true;
  retry.hidden=true;
  status.textContent='Загружаем разделы…';
  try{
   const data=await api('storefrontList',{locationId},'cafe-web-storefront');
   if(request!==revision||locationId!==overviewLocation.value)return;
   const selected=fields.productId.value;
   fields.productId.replaceChildren(...data.products.map(item=>new Option(item.name_ru,item.id)));
   if(data.products.some(item=>item.id===selected))fields.productId.value=selected;
   placements=data.assignments;
   dishes=data.products;
   visibility=data.visibility||{};
   combos=data.combos||[];
   fillPlacement();
   fillVisibility();
   comboFields.comboId.replaceChildren(new Option('Новое комбо',''),...combos.map(row=>new Option(row.product.name_ru,row.product_id)));
   if(typeof selectedCombo==='string')comboFields.comboId.value=selectedCombo;
   fillCombo();
   form.hidden=!data.products.length;
   visibilityForm.hidden=!data.visibility;
   if(marketModeForm&&typeof data.marketSalesEnabled==='boolean'){
    marketModeForm.elements.salesMode.value=data.marketSalesEnabled?'sale':'showcase';
    marketModeForm.hidden=false;
   }
   comboForm.hidden=!Array.isArray(data.combos)||(!dishes.length&&!combos.length);
   if(analytics){analytics.hidden=comboForm.hidden;void loadComboAnalytics();}
   status.textContent=data.products.length?'':'Нет активных блюд.';
  }catch(error){
   if(request!==revision||locationId!==overviewLocation.value)return;
   status.textContent=error.message;
   retry.hidden=false;
  }
 }

 form.onsubmit=async event=>{
  event.preventDefault();
  if(saving||!form.reportValidity())return;
  saving=true;
  const request=++revision,locationId=overviewLocation.value;
  const payload={locationId,productId:fields.productId.value,section:fields.section.value,
   startsAt:fields.startsAt.value,endsAt:fields.endsAt.value,serviceDate:fields.serviceDate.value,
   enabled:fields.enabled.checked,allowPreorder:fields.allowPreorder.checked};
  for(const control of fields)control.disabled=true;
  status.textContent='Сохраняем…';
  try{
   await api('storefrontSave',payload,'cafe-web-storefront');
   if(request!==revision||locationId!==overviewLocation.value)return;
   const index=placements.findIndex(item=>item.product_id===payload.productId&&item.section===payload.section);
   const row={product_id:payload.productId,section:payload.section,starts_at:payload.startsAt,
    ends_at:payload.endsAt,service_date:payload.serviceDate,enabled:payload.enabled,allow_preorder:payload.allowPreorder};
   if(index<0)placements.push(row);
   else placements[index]=row;
   status.textContent='Раздел сохранён.';
  }catch(error){
   if(request===revision&&locationId===overviewLocation.value)status.textContent=error.message;
  }finally{
   saving=false;
   for(const control of fields)control.disabled=false;
  }
 };

 fields.productId.onchange=fields.section.onchange=fillPlacement;
 storefrontPanel.addEventListener('toggle',loadStorefront);
 overviewLocation.addEventListener('change',loadStorefront);
 retry.onclick=loadStorefront;
}
ownerHomeScope.onchange = () => {
 if(ownerHomeScope.value)overviewLocation.value=ownerHomeScope.value;
 overviewLocation.dispatchEvent(new Event('change'));
};
ownerHomePeriod.onchange = () => {
 salesOverview?.clearHome();
 void salesOverview?.refreshHome({force:true});
};
overviewLocation.onchange = () => {
 ownerLinks();
 salesOverview?.clearHome();
 clearOverview();
 updateOverviewLinks();
 void loadOverview();
};
$('webOverviewRefresh').onclick = () => loadOverview(true);
document.addEventListener('umma:staff-inbox-counts',event=>{
 const unread=Number(event.detail?.unread)||0;
 const badge=$('ownerMoreUnread');badge.textContent=unread>99?'99+':String(unread);badge.hidden=!unread;
 $('ownerMoreNav').setAttribute('aria-label',unread?'Ещё · непрочитанных сообщений: '+unread:'Ещё');
 for(const field of overview.querySelectorAll('[data-inbox-metric],[data-owner-inbox]')){
  const value = event.detail[field.dataset.inboxMetric || field.dataset.ownerInbox];
  setOverviewCounter(field, String(value), Number(value) > 0);
 }
});
overview.querySelectorAll('[data-overview-tab]').forEach(button => {
 button.onclick = () => {
  tab(button.dataset.overviewTab, overviewLocation.value,button.dataset.orderFilter);
  window.scrollTo({top:0,behavior:'instant'});
 };
});
window.addEventListener('online', loadOverview);
document.addEventListener('visibilitychange', loadOverview);
setInterval(loadOverview, 15000);

const workModes=$('webWorkModes');
let hasCombinedRole=false;
function tab(name, cafeId, orderFilter, orderChatId=null, requestedOwnerPage='home'){
 const cash=name==='pos'||name==='cashOrders';
 const counter=name==='pos';
 const choosingMode=name==='workModes';
 const nav=document.querySelector('[data-web-tab="'+(cash?'pos':name)+'"]');
 if(choosingMode?!hasCombinedRole:!nav||nav.hidden)return;
 if(counter&&currentTab!=='pos'){
  if(currentTab)counterReturn=currentTab;
  if(cafeId&&cafeId!==locationId()&&!cart.size&&!payOrder&&Array.from($('posLocation').options).some(option=>option.value===cafeId)){
   $('posLocation').value=cafeId;
   $('posLocation').dispatchEvent(new Event('change'));
  }
 }
 if(name!==currentTab&&(counter||currentTab==='pos'))counterOrdersRevision++;
 currentTab=name;notice('');
 $('webMainHeader').hidden=counter;
 $('webMainNav').hidden=counter||choosingMode;
 workModes.hidden=!choosingMode;
 overview.hidden=name!=='overview';
 if(ownerView() && name==='overview')setOwnerPage(requestedOwnerPage);
 else if(ownerView()){
  $('ownerFinanceNav').setAttribute('aria-current','false');
  $('ownerMoreNav').setAttribute('aria-current',String(['messages','admin','portions','kitchen','courier'].includes(name)));
 }
 document.body.dataset.workspace=name;
 $('posCartJump').hidden=name!=='pos'||!cart.size;
 document.querySelector('.web-account-menu')?.removeAttribute('open');
 $('webPos').hidden=name!=='pos';$('webAdmin').hidden=name!=='admin';
 $('webIngredients').hidden=name!=='stock';
 if($('webMessages').parentElement===$('counterMessagesHost')) $('webPos').before($('webMessages'));
 $('webMessages').hidden=name!=='messages';
 $('webCashViews').hidden=name!=='cashOrders';
 $('cafeKitchenPage').hidden=!['cashOrders','orders','kitchen','courier'].includes(name);
 const scopeLabel=$('ownerOrderScopeLabel');
 scopeLabel.hidden=!ownerView()||!['orders','cashOrders'].includes(name);
 if(!scopeLabel.hidden){
  const scopedCafe=me.locations.find(location=>location.id===cafeId);
  scopeLabel.textContent=scopedCafe?.name||(me.locations.length===1?me.locations[0].name:'Все кафе');
 }
 if(counter){setCounterView('sale');void refreshCounterOrders();if(products.length)void refreshStock();}
 else window.ummaKitchenLive?.updateCounterIssues?.([]);
 document.querySelectorAll('[data-web-tab]').forEach(b=>b.setAttribute('aria-current',String((b===nav && (!ownerView() || name!=='overview' || ownerPage==='home')) || (ownerView() && name==='overview' && ['departments','production'].includes(ownerPage) && b.dataset.webTab==='stock'))));
 document.querySelectorAll('[data-cash-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.cashView===name)));
 if(!$('cafeKitchenPage').hidden){
  const boardArgs=[name==='courier',name==='cashOrders'?'payment':orderFilter||'active'];
  if(cafeId)boardArgs.push(cafeId);
  window.ummaKitchen.open(...boardArgs);
 }
 if(name==='portions'&&cafeId){
  const stockLocation=$('readyStockLocation');
  if(Array.from(stockLocation.options).some(o=>o.value===cafeId)&&stockLocation.value!==cafeId){
   stockLocation.value=cafeId;
   stockLocation.dispatchEvent(new Event('change'));
  }
 }
 if(name==='messages'&&orderChatId)$('webMessages').dataset.orderChatId=orderChatId;
 document.dispatchEvent(new CustomEvent('umma:staff-tab',{detail:name}));
 if(name==='overview')void loadOverview();
 if(name==='admin')void staffList().catch(e=>$('webStaffStatus').textContent=e.message);
}
document.querySelectorAll('[data-web-tab],[data-cash-view],[data-work-mode]').forEach(button=>{
 button.onclick=()=>{
  const mode=button.dataset.webTab||button.dataset.cashView||button.dataset.workMode;
  if(mode==='stock'&&ownerView()){ownerAction('departments');return;}
  tab(mode,mode==='orders'&&ownerView()&&ownerHomeScope.options.length>1?ownerHomeScope.value:undefined);
  if(mode==='pos'&&currentTab==='pos')void window.ummaCounterFullscreen?.enter();
  window.scrollTo({top:0,behavior:'instant'});
 };
});
$('counterExit').onclick=()=>{
 if(busy)return;
 tab(hasCombinedRole?'kitchen':counterReturn);
 window.scrollTo({top:0,behavior:'instant'});
};
$('webCashShift').onclick=()=>{
 if(currentTab!=='cashOrders')tab('cashOrders');
 const panel=$('cafeCashPanel');
 if(panel?.hidden)$('cafeCashToggle').click();
 else panel?.scrollIntoView({behavior:'smooth',block:'start'});
};
$('webInviteCopy')?.addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('webInviteLink').href);$('webInviteResult').textContent='Приглашение скопировано. Передайте его сотруднику.';}catch{$('webInviteResult').textContent='Нажмите и удерживайте ссылку приглашения, затем выберите «Копировать ссылку».';}});
function syncWorkKeyboard(){const viewport=window.visualViewport;const field=document.activeElement;const editing=field&&/^(INPUT|TEXTAREA|SELECT)$/.test(field.tagName);const closedHeight=document.documentElement.clientHeight||window.innerHeight;document.body.classList.toggle('work-keyboard-open',Boolean(viewport&&editing&&closedHeight-viewport.height>140));}
window.visualViewport?.addEventListener('resize',syncWorkKeyboard);document.addEventListener('focusin',syncWorkKeyboard);document.addEventListener('focusout',()=>document.body.classList.remove('work-keyboard-open'));

function syncCounterChatViewport(){
 const viewport=window.visualViewport;
 const counter=$('webPos');
 const field=document.activeElement;
 const editing=field?.matches('textarea, input[type="search"]')&&$('webMessages').contains(field);
 const keyboard=currentTab==='pos'&&counterView==='messages'&&(editing||counter.classList.contains('counter-chat-keyboard'))&&
  viewport?.scale===1&&document.documentElement.clientHeight-viewport.height>120;
 const height=keyboard?Math.floor(viewport.height)+'px':'';
 if(height===counter.style.getPropertyValue('--counter-chat-height'))return;
 const history=counter.querySelector('.work-counter-thread .connect-thread');
 const atLatest=history&&history.scrollHeight-history.scrollTop-history.clientHeight<4;
 counter.classList.toggle('counter-chat-keyboard',Boolean(keyboard));
 if(keyboard)counter.style.setProperty('--counter-chat-height',height);
 else counter.style.removeProperty('--counter-chat-height');
 if(atLatest)history.scrollTop=history.scrollHeight;
}
document.addEventListener('focusin',syncCounterChatViewport);
document.addEventListener('focusout',()=>window.requestAnimationFrame(syncCounterChatViewport));
window.visualViewport?.addEventListener('resize',syncCounterChatViewport);
window.addEventListener('resize',syncCounterChatViewport);

const cashField=$('posCash');
const cashPanel=cashField.closest('.counter-payment-controls');
const cashViewport=window.visualViewport;
let cashClosedHeight=0;
let cashViewportWidth=0;
function syncCashKeyboard(){
 const layoutHeight=document.documentElement.clientHeight||window.innerHeight;
 const height=cashViewport?.height||layoutHeight;
 const width=document.documentElement.clientWidth||window.innerWidth;
 const docked=document.body.classList.contains('counter-cash-keyboard');
 const active=document.activeElement;
 const editing=active===cashField||docked&&(active===$('posSubmit')||active===document.body);
 const visible=currentTab==='pos'&&counterView==='payment'&&!$('posForm').hidden&&!$('posCashLabel').hidden&&!cashField.disabled;
 if(!editing||!visible||width!==cashViewportWidth){
  cashClosedHeight=layoutHeight;
  cashViewportWidth=width;
 }
 // Android can resize the layout viewport. Safari usually resizes only the visual viewport.
 const layoutResized=window.matchMedia?.('(any-pointer: coarse)').matches&&cashClosedHeight-layoutHeight>120;
 const viewportReduced=layoutHeight-height>120;
 const keyboard=editing&&visible&&(layoutResized||viewportReduced);
 if(keyboard){
  const bottom=(cashViewport?.offsetTop||0)+height;
  cashPanel.style.setProperty('--counter-keyboard-inset',Math.max(0,layoutHeight-bottom)+'px');
  cashPanel.style.setProperty('--counter-keyboard-height',height+'px');
 }else if(!viewportReduced&&!layoutResized){
  cashClosedHeight=layoutHeight;
 }
 document.body.classList.toggle('counter-cash-keyboard',keyboard);
}
document.addEventListener('focusin',syncCashKeyboard);
document.addEventListener('focusout',()=>window.requestAnimationFrame(syncCashKeyboard));
window.addEventListener('resize',syncCashKeyboard);
cashViewport?.addEventListener('resize',syncCashKeyboard);
cashViewport?.addEventListener('scroll',syncCashKeyboard);
$('posCartJump').onclick=()=>{
 $('counterSale').dataset.basket='open';
 $('counterContent').scrollTop=0;
 updateCartJump();
 $('posBackToProducts').focus();
};
if($('posClearCart'))$('posClearCart').onclick=()=>{
 if(busy||!cart.size||counterView!=='sale'||!window.confirm('Очистить только текущую корзину? Уже оформленные заказы не изменятся.'))return;
 cart.clear();resetSaleService();renderCart();menu();syncCustomerScreen(true);
};
function openCounterCatalog(){
 delete $('counterSale').dataset.basket;
 $('counterContent').scrollTop=0;
 updateCartJump();
 $('posSearch').focus({preventScroll:true});
}
$('posBackToProducts').onclick=openCounterCatalog;
$('webLogout').onclick=async()=>{try{await api('logout');}catch{}auth.clear();location.replace(new URL('staff.html',location.href));};
window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;});$('webInstall').onclick=async()=>{if(installPrompt){await installPrompt.prompt();installPrompt=null;}else notice('В меню браузера выберите «Установить приложение» или «Добавить на главный экран». В Safari: «Поделиться» → «На экран Домой».');};
$('counterMessageOpen').onclick=()=>{
 if(busy||$('counterMessagesTab').hidden)return;
 setCounterView('messages',{openUnread:true});
};
document.addEventListener('umma:staff-inbox-counts',event=>{
 const unread=counterUnread=Number(event.detail?.unread)||0;
 const badge=$('counterMessageBadge'),tabButton=$('counterMessagesTab');
 const label=unread>99?'99+':String(unread);
 badge.hidden=!unread;
 badge.textContent=label;
 tabButton.setAttribute('aria-label',unread?'Сообщения, непрочитанных: '+label:'Сообщения');
 syncCounterMessageAlert();
 const message=$('counterMessageAlertText');
 const text=unread===1?'Новое сообщение от клиента':unread?'Непрочитанные сообщения клиентов: '+label:'';
 if(message.textContent!==text)message.textContent=text;
});
document.addEventListener('umma:staff-counter-inbox-access',()=>{
 $('counterMessagesTab').hidden=false;
 renderCounterOrders();
 syncPaymentChat();
 document.querySelector('[data-web-tab="messages"]').hidden=false;
 if(requested==='messages'&&currentTab==='workModes')tab('messages');
});
async function boot(){me=await api('me');window.ummaCafeEpoch?.apply(me.cafeResetEpoch);auth.setActor(Number(me.user.id));window.ummaRole=me.user.role;window.ummaUser=me.user;$('webIdentity').textContent=me.user.name||'Сотрудник';$('webLogin').hidden=true;$('webLogout').hidden=false;window.ummaStaffDeviceLogin?.enable();
const owner=me.user.role==='super_admin',roles=me.assignments||[],sell=owner||roles.some(a=>['cashier','manager','kitchen'].includes(a.staff_role)&&a.can_accept_payments),courier=owner||roles.some(a=>a.staff_role==='courier'),kitchen=owner||roles.some(a=>a.staff_role!=='courier');
const roleLabels={manager:'Менеджер',cashier:'Кассир',kitchen:'Кухня',waiter:'Официант',courier:'Курьер'};
const isCombinedRole=a=>a.staff_role==='kitchen'&&a.can_accept_payments===true;
$('webRole').textContent=owner?'Владелец':Array.from(new Set(roles.map(a=>isCombinedRole(a)?'Стойка и кухня':roleLabels[a.staff_role]).filter(Boolean))).join(' · ');
const canMessage=owner||roles.some(a=>['manager','cashier','waiter'].includes(a.staff_role));
$('counterMessagesTab').hidden=!canMessage;
const managerLocations=me.locations.filter(l=>owner||roles.some(a=>a.location_id===l.id&&a.staff_role==='manager'));
overviewLocation.replaceChildren(...managerLocations.map(l=>{
 const option=document.createElement('option');option.value=l.id;option.textContent=l.name;return option;
}));
if(owner){
 const all=document.createElement('option');all.value='';all.textContent='Все кафе';
 const options=[...overviewLocation.options].map(option=>option.cloneNode(true));
 ownerHomeScope.replaceChildren(...(options.length>1?[all,...options]:options));
}
const hasSingleCafe=managerLocations.length===1;
overviewLocation.closest('label').hidden=hasSingleCafe;
$('webOverviewCafeName').hidden=!hasSingleCafe;
$('webOverviewCafeName').textContent=hasSingleCafe?managerLocations[0].name:'';
updateOverviewLinks();
ownerLinks();
const hasKitchen=owner||roles.some(a=>['kitchen','manager'].includes(a.staff_role));
const hasOrderDesk=owner||sell||roles.some(a=>['manager','cashier','waiter'].includes(a.staff_role));
const stockLocations=me.locations.filter(l=>owner||roles.some(a=>a.location_id===l.id&&['kitchen','manager'].includes(a.staff_role)));
hasCombinedRole=!owner&&roles.some(a=>isCombinedRole(a)&&stockLocations.some(l=>l.id===a.location_id));
$('webOwnerManagerLink').hidden=requested==='owner-manager'||!stockLocations.length;
for(const id of ['webUmmaAiOpen','counterUmmaAiOpen','workModeUmmaAiOpen']){
 const button=$(id);
 if(!button)continue;
 button.hidden=!stockLocations.length;
 button.onclick=()=>{
  if(busy)return;
  tab('stock');
  document.dispatchEvent(new Event('umma:owner-manager-assistant-open'));
 };
}
const warehouseRoot=$('webOwnerManager');
warehouseRoot.ummaLocations=stockLocations;
if(requested==='owner-manager'&&!owner){
 window.ummaCounterFullscreen?.leave();
 document.body.dataset.workspace='owner-manager';
 $('webWorkspace').hidden=true;
 document.body.append(warehouseRoot);
 warehouseRoot.hidden=false;
 document.dispatchEvent(new Event('umma:owner-manager-open'));
 return;
}
if(requested==='owner-manager'&&owner)warehouseRoot.dataset.aiOnStart='true';
if(requested==='stock'&&!stockLocations.length){
 $('webStockDenied').hidden=false;
 return;
}
$('webWorkspace').hidden=false;
for(const [name,allowed]of [['overview',!!managerLocations.length],['pos',sell],['kitchen',hasKitchen],['portions',!!stockLocations.length],['stock',!!stockLocations.length],['orders',hasOrderDesk],['courier',courier],['admin',!!managerLocations.length],['messages',canMessage]])document.querySelector('[data-web-tab="'+name+'"]').hidden=!allowed;
const options=(sell&& !owner?me.locations.filter(l=>roles.some(a=>a.location_id===l.id&&['cashier','manager','kitchen'].includes(a.staff_role)&&a.can_accept_payments)):me.locations).map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join('');$('posLocation').innerHTML=options;$('webStaffLocation').innerHTML=me.locations.map(l=>'<option value="'+esc(l.id)+'">'+esc(l.name)+'</option>').join('');
syncCounterLocation();
if(sell)showPair(screen());
counterReturn=managerLocations.length?'overview':roles.some(a=>a.staff_role==='cashier')?'cashOrders':hasKitchen?'kitchen':'orders';
$('counterExit').textContent=hasCombinedRole?'Кухня':'К кабинету';
$('webInvitePanel').hidden=!owner;
$('webStaffDescription').textContent=owner?'Управляйте ролями и доступом сотрудников к рабочему кабинету.':'Сотрудники, назначенные в ваши кафе.';
document.body.classList.toggle('work-owner',owner);
$('ownerFinanceNav').hidden=!owner;
$('ownerMoreNav').hidden=!owner;
$('ownerFinanceViews').hidden=!owner;
if(owner){
 $('webSales').dataset.ownerFinanceView='sales';
 $('webSalesTitle').textContent='Финансовый отчёт';
 document.querySelector('[data-web-tab="overview"] span').textContent='Главная';
 document.querySelector('[data-web-tab="stock"] span').textContent='Отделы';
 document.querySelector('#webMainHeader .web-brand small').textContent='Кабинет владельца';
 overview.querySelector('.owner-cash-details').open=false;
 overview.querySelector('.owner-payment-history').open=false;
}

document.body.classList.toggle('work-management',!!managerLocations.length);
document.body.classList.toggle('work-counter-alerts',owner||roles.some(a=>['kitchen','manager'].includes(a.staff_role)&&a.can_accept_payments));
document.body.classList.toggle('work-waiter',roles.some(a=>a.staff_role==='waiter')&&!owner&&!managerLocations.length);
document.body.classList.toggle('work-cash-access', sell||!!managerLocations.length||roles.some(a=>a.staff_role==='waiter'&&a.can_accept_payments));
document.dispatchEvent(new CustomEvent('umma:staff-ready',{detail:me}));
warehouseRoot.hidden=false;
document.dispatchEvent(new CustomEvent('umma:ingredient-stock-configure',{detail:{locations:stockLocations,kitchenOnly:!managerLocations.length}}));
tab((requested==='stock'||owner&&requested==='owner-manager')?'stock':owner&&requested==='finance'?'overview':canMessage&&requested==='messages'?'messages':requested==='portions'&&stockLocations.length?'portions':['counter','pos'].includes(requested)&&sell?'pos':managerLocations.length?'overview':hasCombinedRole?'workModes':sell?'pos':hasKitchen?'kitchen':kitchen?'orders':'courier',undefined,undefined,null,owner&&requested==='finance'?'company':'home');
if(sell){
 try{
  const r=await fetch(base+'cafe-menu',{signal:AbortSignal.timeout(15000)}),d=await r.json();
  if(!r.ok||!d.ok)throw Error('Не удалось загрузить меню');
  products=(d.products||[]).filter(p=>p.is_active!==false&&p.price_vnd!=null&&!p.catalog_preview&&!p.photo_only);
  assortmentByLocation=d.assortment||{};cafeLocations=d.locations||[];inventory=d.inventory||[];stockControl=d.inventoryControlEnabled===true;try{await loadAvailability();}catch(error){notice(error.message);}renderCart();menu();
 }catch(error){$('posProducts').textContent=error.message+'. Обновите страницу для повторной загрузки.';}
}
}
$('webLoginForm').onsubmit=async e=>{e.preventDefault();$('webLoginSubmit').disabled=true;$('webLoginSubmit').textContent=invite?'Создаём доступ…':'Входим…';$('webLoginError').textContent='';try{const d=await api(invite?'activate':'login',{login:$('webLoginName').value,password:$('webPassword').value,...(invite?{invite}:{})});auth.save(d.token);history.replaceState(null,'',location.pathname+location.search);$('webPassword').value='';await boot();}catch(err){$('webLoginError').textContent=err.message;}finally{$('webLoginSubmit').disabled=false;$('webLoginSubmit').textContent=invite?'Создать доступ':'Войти';}};
// A recovered order still needs its payment checked against the actual receipt.
document.addEventListener('umma:cafe-operation-recovered',async event=>{
 const {payload,result:recovered}=event.detail;
 if(currentTab!=='pos')return;
 if(payload.action==='addItems'&&recovered.orderId){
  tableOrderSaved({id:recovered.orderId,orderNumber:recovered.orderNumber,totalVnd:recovered.totalVnd},true);
  void refreshCounterOrders({afterMutation:true});
  return;
 }
 if(!payload.staffOrder||!recovered.order)return;
 if(payload.locationId!==locationId()){
  if(!Array.from($('posLocation').options).some(option=>option.value===payload.locationId))return;
  $('posLocation').value=payload.locationId;
  $('posLocation').dispatchEvent(new Event('change'));
 }
 if(payload.orderType==='dine_in'&&payload.paymentTiming==='later'){
  chooseTable(tableNumber({customer_name:payload.customerName}));
  tableOrderSaved(recovered.order,false);
  void refreshCounterOrders({afterMutation:true});
  return;
 }
 const items=payload.items.map(line=>{
  const base=products.find(item=>item.id===line.productId);
  const product=line.comboSelection?.extraEggs?window.ummaCafeCombo.eggServing(base,line.comboSelection.extraEggs):base;
  return {product_name_ru:product?.name_ru||product?.name_en||'Блюдо',quantity:line.quantity};
 });
 const recoveredSale={orderType:payload.orderType||'pickup',deliveryAddress:payload.deliveryAddress,...recovered.order,items,staffCounter:true,paymentMethod:recovered.paymentMethod||(payload.action==='create'?'bank_transfer':payload.paymentMethod),
  paymentStatus:recovered.paymentStatus||'pending',status:recovered.status||recovered.order.status};
 cart.clear();resetSaleService();$('posCash').value='';renderCart();
 setCounterView('payment');showPayment(recoveredSale);
 try{
  showPayment(recoveredSale,recovered.payment||await paymentDetails(recoveredSale));
  result(recoveredSale.paymentStatus==='paid'?'Оплата подтверждена.':'Прежний заказ восстановлен. Проверьте оплату.');
 }
 catch(error){result(error.message);}
 void refreshCounterOrders();
});
let stockRefreshing=false;
async function refreshStock(){
 if(!me||stockRefreshing||busy||document.hidden||currentTab!=='pos')return;
 stockRefreshing=true;
 try{
  const response=await fetch(base+'cafe-menu',{cache:'no-store',signal:AbortSignal.timeout(12000)});
  const data=await response.json();
  if(!response.ok||!data.ok)return;
  if(Array.isArray(data.products)){
   products=data.products.filter(p=>p.is_active!==false&&p.price_vnd!=null&&!p.catalog_preview&&!p.photo_only);
  }
  assortmentByLocation=data.assortment||{};cafeLocations=data.locations||[];inventory=data.inventory||[];
  await loadAvailability();
  if(currentTab!=='pos'||busy)return;
  const currentPrices=new Map(available().map(product=>[product.id,product.price_vnd]));
  let changed=false;
  for(const [id,line] of cart){
   const basePrice=currentPrices.get(line.product.productId||id);
   const price=basePrice==null?null:basePrice+(line.product.eggExtraCount||0)*10000;
   if(line.product.comboSelection||price==null||price===line.product.price_vnd)continue;
   cart.set(id,{...line,product:{...line.product,price_vnd:price}});
   changed=true;
  }
  menu();
  if(changed&&!payOrder){
   $('posCash').value='';
   renderCart();
   result('Цена в корзине обновилась. Проверьте итог перед оплатой.');
  }else paymentFields();
 }catch{}finally{stockRefreshing=false;}
}
document.addEventListener('umma:stock-changed',refreshStock);
document.addEventListener('umma:cafe-events',refreshCounterOrders);
document.addEventListener('visibilitychange',refreshCounterOrders);
window.addEventListener('online',refreshCounterOrders);
setInterval(refreshStock,5000);
setInterval(refreshCounterOrders,5000);
document.addEventListener('umma:fulfillment-realtime',()=>{
 void refreshCounterOrders();
 if (!$('cafeKitchenPage')?.hidden && currentTab!=='pos') void window.ummaKitchen?.refresh({silent:true,afterMutation:true});
});
setInterval(()=>{if($('screenPairState').dataset.syncError)syncCustomerScreen(true);},5000);
function bootSession(){
 void boot().catch(error=>{
  $('webLoginError').textContent=error.message;
  notice(error.message);
  window.ummaCounterFullscreen?.leave();
  if(error.status===401)auth.clear();
 });
}
document.addEventListener('umma:staff-device-login',bootSession);
if(auth.credential()&&!invite)bootSession();
})();
