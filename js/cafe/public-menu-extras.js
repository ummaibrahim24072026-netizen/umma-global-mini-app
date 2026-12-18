/* Browser guest checkout uses the same bank accounts and VietQR as the mini-app.
   The random request key is a receipt capability. No client action marks an order paid. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const banks=[['vcb','Vietcombank'],['mb','MB Bank'],['bidv','BIDV'],['acb','ACB ONE'],['ocb','OCB OMNI'],['icb','VietinBank']];
let order=null,context=null,inFlight=false,lastQr='',lastPoll=0;
let guestProofState=null;
let switchBusy=false,switchRevision=0,switchOpenId=null;
const methodOf=value=>({RUB:'sber',KZT:'kaspi',USDT:'usdt',USD:'usd',EUR:'eur'}[value.payment?.currency]||value.paymentMethod);
const receiptConfirmations=new Set();
const proofFormats={pdf:'application/pdf',jpeg:'image/jpeg',jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
const proofHint='Чек в PDF, JPG, PNG или WEBP · до 5 МБ';
const proofResumeKey='umma-menu-proof-resume-v1';
const proofMaxBytes=5*1024*1024;
function rememberProofOrder(id){
 try{localStorage.setItem(proofResumeKey,JSON.stringify({id,at:Date.now()}));}catch{}
}
function forgetProofOrder(id){
 try{if(JSON.parse(localStorage.getItem(proofResumeKey)||'null')?.id===id)localStorage.removeItem(proofResumeKey);}catch{}
}
// Read only a bounded header to choose resize dimensions before decoding.
async function proofImageSize(file,mime){
 const view=new DataView(await file.slice(0,256*1024).arrayBuffer());
 const n=view.byteLength;
 if(mime==='image/png'&&n>=24&&view.getUint32(0)===0x89504e47)return [view.getUint32(16),view.getUint32(20)];
 if(mime==='image/jpeg'&&n>=4&&view.getUint16(0)===0xffd8){
  for(let i=2;i+4<n;){
   if(view.getUint8(i++)!==255)break;
   while(i<n&&view.getUint8(i)===255)i++;
   if(i>=n)break;
   const m=view.getUint8(i++);
   if(m===0xda||m===0xd9)break;
   if(m===1||(m>=0xd0&&m<=0xd7))continue;
   if(i+2>n)break;
   const len=view.getUint16(i);
   if(len<2||i+len>n)break;
   if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(m)&&len>=7)return [view.getUint16(i+5),view.getUint16(i+3)];
   i+=len;
  }
 }
 if(mime==='image/webp'&&n>=30&&view.getUint32(0)===0x52494646&&view.getUint32(8)===0x57454250){
  const tag=view.getUint32(12);
  if(tag===0x56503858)return [1+view.getUint8(24)+256*view.getUint8(25)+65536*view.getUint8(26),1+view.getUint8(27)+256*view.getUint8(28)+65536*view.getUint8(29)];
  if(tag===0x5650384c&&view.getUint8(20)===0x2f){const bits=view.getUint32(21,true);return [1+(bits&16383),1+((bits>>>14)&16383)];}
  if(tag===0x56503820&&view.getUint8(23)===0x9d&&view.getUint8(24)===1&&view.getUint8(25)===0x2a)return [view.getUint16(26,true)&16383,view.getUint16(28,true)&16383];
 }
 return null;
}
async function prepareProof(file,mimeType){
 if(mimeType==='application/pdf')return {file,mimeType};
 // Small ordinary screenshots do not need to be re-encoded; PDFs are never converted.
 if(typeof file.slice!=='function'||typeof file.slice(0,1).arrayBuffer!=='function'){
  if(file.size<=512*1024)return {file,mimeType};
  throw Error('Image resize unavailable');
 }
 const size=await proofImageSize(file,mimeType);
 if(!size){if(file.size<=512*1024)return {file,mimeType};throw Error('Unsupported image header');}
 const [width,height]=size;
 if(!width||!height||width*height>50000000)throw Error('Image too large');
 if(file.size<=512*1024&&Math.max(width,height)<=2000)return {file,mimeType};
 if(typeof createImageBitmap!=='function')throw Error('Image resize unavailable');
 const ratio=Math.min(1,2000/Math.max(width,height));
 let bitmap,canvas;
 try{
  // Use one resize dimension to preserve the aspect ratio, including EXIF orientation.
  const resizeWidth=Math.max(1,Math.round(width*ratio));
  bitmap=await createImageBitmap(file,{resizeWidth,resizeQuality:'high',imageOrientation:'from-image'});
  const scale=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
  canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
  const ctx=canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Canvas unavailable');
  ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
  bitmap.close();bitmap=null;
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(Error('Image encoding failed')),'image/jpeg',0.9));
  if(blob.size>proofMaxBytes)throw Error('Image too large');
  return {file:blob,mimeType:'image/jpeg'};
 }finally{bitmap?.close();if(canvas){canvas.width=0;canvas.height=0;}}
}
function renderGuestProof(required,value,{API,t}){
 const section=$('guestTransferProof'), receipt=$('success');
 section.hidden=!(required&&value.requestKey);
 if(section.hidden){
  receipt.removeAttribute('data-proof-sent');
  return;
 }
 const button=$('attachGuestTransferProof'),input=$('guestTransferProofFile'),status=$('guestTransferProofStatus');
 const refresh=state=>{
  if(guestProofState!==state||order?.id!==value.id||section.hidden)return;
  receipt.toggleAttribute('data-proof-sent',state.sent);
  button.hidden=state.sent;
  button.disabled=state.sending||switchBusy;
  const switchHost=$('guestPaymentSwitch');if(switchHost&&(state.sent||state.sending))switchHost.hidden=true;
  status.textContent=t(state.sent?'Чек отправлен':state.sending?'Отправляем чек…':state.message);
 };
 const request=async(action,file={})=>{
  const res=await fetch(API+'cafe-transfer-proof',{
   method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(30000),
   body:JSON.stringify({action,requestKey:value.requestKey,orderId:value.id,...file})
  });
  const result=await res.json();
  if(!res.ok||!result.ok)throw Error('Receipt unavailable');
  return result;
 };
 if(guestProofState?.id!==value.id){
  const state=guestProofState={id:value.id,sent:false,sending:false,message:proofHint};
  void request('guestMine').then(result=>{
   if(result.proofs.length){state.sent=true;forgetProofOrder(value.id);refresh(state);}
  }).catch(()=>{});
 }
 const state=guestProofState;
 refresh(state);
 button.onclick=()=>{rememberProofOrder(value.id);input.click();};
 input.oncancel=()=>forgetProofOrder(value.id);
 input.onchange=async()=>{
  const file=input.files?.[0];
  input.value='';
  if(!file||state.sending||state.sent||switchBusy)return;
  const mimeType=file.type||proofFormats[file.name.split('.').at(-1)?.toLowerCase()];
  const maxBytes=mimeType==='application/pdf'?proofMaxBytes:20*1024*1024;
  if(!Object.values(proofFormats).includes(mimeType)||file.size>maxBytes||!file.size){
   state.message=proofHint;
   refresh(state);
   return;
  }
  rememberProofOrder(value.id);
  state.sending=true;
  refresh(state);
  try{
   const prepared=await prepareProof(file,mimeType);
   const base64=await new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]);
    reader.onerror=()=>reject(reader.error);
    reader.onabort=()=>reject(Error('File reading cancelled'));
    reader.readAsDataURL(prepared.file);
   });
   await request('guestSubmit',{mimeType:prepared.mimeType,base64});
   state.sent=true;
  }catch{
   try{state.sent=(await request('guestMine')).proofs.length>0;}catch{}
   state.message='Не удалось отправить чек. Попробуйте ещё раз.';
  }finally{
   if(state.sent)forgetProofOrder(value.id);
   state.sending=false;
   refresh(state);
  }
 };
}
function renderBankQr(payment){
 if(payment.qrPayload===lastQr)return;
 const qr=window.qrcode(0,'M');
 qr.addData(payment.qrPayload);
 qr.make();
 const size=qr.getModuleCount(),scale=8,padding=4;
 const canvas=document.createElement('canvas');
 canvas.width=canvas.height=(size+padding*2)*scale;
 const ctx=canvas.getContext('2d');
 ctx.fillStyle='#fff';
 ctx.fillRect(0,0,canvas.width,canvas.height);
 ctx.fillStyle='#000';
 for(let row=0;row<size;row++){
  for(let col=0;col<size;col++){
   if(qr.isDark(row,col))ctx.fillRect((col+padding)*scale,(row+padding)*scale,scale,scale);
  }
 }
 const data=canvas.toDataURL('image/png');
 $('paymentQr').src=data;
 $('saveQr').href=data;
 $('saveQr').download='UMMA-'+order.orderNumber+'.png';
 lastQr=payment.qrPayload;
}
function renderBankPayment(){
 const payment=order.payment,selected=$('paymentBank').value;
 const showQr=selected==='vcb';
 const openBank=$('openBank');
 $('guestPaymentQr').hidden=!showQr;
 openBank.hidden=showQr;
 if(showQr){
  openBank.removeAttribute('href');
  renderBankQr(payment);
  return;
 }
 const url=new URL('https://dl.vietqr.io/pay');
 url.search=new URLSearchParams({
  ba:payment.account+'@'+(payment.bankCode||'vcb'),
  am:String(payment.amount),
  tn:payment.reference,
  app:selected,
  url:location.origin+location.pathname
 });
 openBank.href=url.href;
}
function receiptDetails(value,{t,money,receiptPhoto}){
 const details=$('receiptDetails');
 details.hidden=!value.items?.length;
 const rows=[];
 const addRow=(label,amount,quantityPrice,photo,components)=>{
  const row=document.createElement('div'),copy=document.createElement('span'),sum=document.createElement('strong');
  copy.textContent=label;
  if(quantityPrice){
   row.className='receipt-item';
   const quantity=document.createElement('small');
   quantity.textContent=quantityPrice;
   copy.append(quantity);
   if(components?.length){
    const folded=document.createElement('details'), heading=document.createElement('summary');
    heading.textContent=t('Состав');
    folded.append(heading);
    for(const component of components){
     const line=document.createElement('small');
     const i18n=window.ummaMenuI18n;
     line.textContent=component.unit&&window.ummaCafeCombo
      ? window.ummaCafeCombo.label(component,{name:p=>i18n.field(p,'name'),number:i18n.number,t})
      : i18n.field(component,'name')+' · '+i18n.number(component.weightG)+' '+t('г');
     folded.append(line);
    }
    copy.append(folded);
   }
  }
  sum.textContent=money(amount);
  if(photo){
   const image=document.createElement('img');
   image.className='receipt-item-photo';
   image.alt='';
   image.addEventListener('error',()=>image.remove(),{once:true});
   image.src=photo;
   row.append(image);
  }
  row.append(copy,sum);
  rows.push(row);
 };
 for(const item of value.items||[]){
  addRow(window.ummaMenuI18n.field(item,'name'),item.lineTotalVnd,item.quantity+' × '+money(item.unitPriceVnd),receiptPhoto?.(item,value),item.comboComponents);
 }
 const delivery=(value.orderType||value.order_type)==='delivery';
 if(delivery||value.deliveryFeeVnd||value.discountVnd)addRow(t('Стоимость блюд'),value.subtotalVnd);
 if(delivery||value.deliveryFeeVnd)addRow(t('Стоимость доставки'),value.deliveryFeeVnd??0);
 if(value.discountVnd)addRow(t('Скидка'),-value.discountVnd);
 details.replaceChildren(...rows);
 const cash=$('receiptCash'),receipt=value.cashReceipt;
 cash.hidden=!(value.paymentMethod==='cash'&&value.paymentStatus==='paid'&&receipt);
 if(!cash.hidden){
  $('receiptTendered').textContent=money(receipt.tenderedVnd);
  $('receiptChange').textContent=money(receipt.changeVnd);
 }
}
function convert(amount,quote){
 const digits=quote.currency==='USDT'?6:2;
 const units=amount/Number(quote.vndPerUnit)*10**digits;
 return (['USD','EUR'].includes(quote.currency)?Math.ceil(units):Math.round(units))/10**digits;
}
function formatForeign(amount,currency){
 const locale=window.ummaMenuI18n?.locale()||'ru';
 return currency==='USDT'
  ?new Intl.NumberFormat(locale,{maximumFractionDigits:6}).format(amount)+' USDT'
  :new Intl.NumberFormat(locale,{style:'currency',currency,currencyDisplay:currency==='KZT'?'narrowSymbol':'symbol'}).format(amount);
}
function renderForeignPayment(value,waiting){
 const payment=waiting&&value.payment;
 const show=payment&&['USD','EUR'].includes(payment.currency);
 const section=$('guestForeignPayment');
 if(!section)return;
 section.hidden=!show;
 if(!show)return;
 const {currency,vndPerUnit,amount,bankName,recipient,account,network}=payment;
 $('guestForeignAmount').textContent=formatForeign(vndPerUnit?convert(value.totalVnd,payment):amount,currency);
 for(const [id,text] of Object.entries({Bank:bankName,Recipient:recipient,Account:account,Network:network})){
  $('guestForeign'+id+'Row').hidden=!text;
  $('guestForeign'+id).textContent=text||'';
 }
}
function renderNumberTransfer(value,waiting,t,previousOrderId){
 const payment=value.payment;
 const section=$('numberTransfer');
 if(!section)return;
 const status=$('transferCopyStatus');
 if(previousOrderId!==value.id)status.textContent='';
 section.hidden=!(waiting&&['RUB','KZT','USDT'].includes(payment?.currency));
 if(section.hidden)return;
 const ruble=payment.currency==='RUB', crypto=payment.currency==='USDT';
 const account=String((ruble?payment.phone:payment.account)??'').trim();
 $('transferAmount').textContent=formatForeign(ruble?payment.kopecks/100:payment.amount,payment.currency);
 $('transferRateRow').hidden=!ruble;
 if(ruble){
  const locale=window.ummaMenuI18n?.locale()||'ru';
  $('transferRate').textContent='1 ₽ = '+new Intl.NumberFormat(locale,{maximumFractionDigits:8}).format(payment.rate)+' ₫';
 }
 $('transferBankRow').hidden=crypto;
 $('transferBank').textContent=payment.bankName||'';
 $('transferRecipientRow').hidden=!payment.recipient;
 $('transferRecipient').textContent=payment.recipient||'';
 $('transferNetworkRow').hidden=!(crypto&&payment.network);
 $('transferNetwork').textContent=payment.network||'';
 const label=crypto?'Адрес кошелька':'Телефон для перевода';
 $('transferNumberLabel').dataset.i18n=label;
 $('transferNumberLabel').textContent=t(label);
 $('transferNumber').textContent=account;
 $('rubleBankPickerTitle').hidden=!ruble;
 $('rubleBankLinks').hidden=!ruble;
 const copy=$('copyTransferNumber');
 const copyLabel=crypto?'Скопировать адрес':'Скопировать только номер';
 copy.dataset.i18n=copyLabel;
 copy.textContent=t(copyLabel);
 copy.hidden=!account;
 const copyAccount=async()=>{
  let message;
  try{
   await navigator.clipboard.writeText(account);
   message=crypto?'Адрес скопирован':'Номер скопирован';
  }catch{
   message=crypto?'Скопируйте адрес кошелька вручную.':'Скопируйте номер из реквизитов вручную.';
  }
  if(order?.id===value.id&&!section.hidden)status.textContent=t(message);
 };
 copy.onclick=copyAccount;
 $('rubleBankLinks').onclick=event=>{
  if(ruble&&account&&event.target.closest('a'))void copyAccount();
 };
}
function renderDeliveryConfirmation(value,ctx){
 const button=$('confirmDeliveryReceipt');
 if(!button)return;
 button.hidden=value.orderType!=='delivery'||value.deliveryStatus!=='picked_up'||
  value.status!=='ready'||value.paymentStatus!=='paid'||!value.requestKey||Boolean(value.greenSmStage);
 button.disabled=receiptConfirmations.has(value.id);
 if(button.hidden)return;
 button.onclick=async()=>{
  if(receiptConfirmations.has(value.id)||!window.confirm(ctx.t('Подтвердите, что курьер передал вам заказ.')))return;
  receiptConfirmations.add(value.id);
  button.disabled=true;
  try{
   const res=await fetch(ctx.API+'cafe-guest-receipt',{
    method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({orderId:value.id,requestKey:value.requestKey}),signal:AbortSignal.timeout(15000)
   });
   const data=await res.json();
   if(!res.ok||!data.ok)throw Error();
   Object.assign(value,{status:data.status,deliveryStatus:data.deliveryStatus});
   ctx.updated(value);
  }catch{
   if(order===value&&value.status!=='completed')$('syncState').textContent=ctx.t('Не удалось подтвердить получение. Попробуйте ещё раз.');
  }finally{
   receiptConfirmations.delete(value.id);
   if(order===value)button.disabled=false;
  }
 };
}
function renderPaymentSwitch(value,ctx){
 const host=$('guestPaymentSwitch');if(!host)return;
 const {t,API}=ctx;
 const lang=(document.documentElement.lang||'ru').split('-')[0];
 const tr=(ru,en,vi)=>lang==='ru'?ru:lang==='vi'?vi:en;
 const labels={cash:value.orderType==='delivery'?tr('Наличные курьеру','Cash to courier','Tiền mặt cho tài xế'):t('Наличные'),qr:t('QR-код'),usd:t('Наличные USD'),eur:t('Наличные EUR'),sber:t('Перевод на Сбербанк'),kaspi:t('Перевод на Kaspi'),usdt:'USDT'};
 const method=methodOf(value);
 const proofLocked=guestProofState?.id===value.id&&(guestProofState.sent||guestProofState.sending);
 const allowed=Boolean(value.requestKey&&value.status==='pending'&&value.paymentStatus==='pending'&&!value.grabDelivery&&(!value.greenSmStage||value.greenSmStage==='awaiting')&&labels[method]&&!proofLocked);
 host.hidden=!allowed;
 if(!allowed){switchOpenId=null;return;}
 const toggle=$('guestPaymentSwitchToggle'),panel=$('guestPaymentSwitchPanel'),select=$('guestPaymentSwitchChoice'),apply=$('guestPaymentSwitchApply'),msg=$('guestPaymentSwitchStatus');
 toggle.textContent=tr('Изменить форму оплаты','Change payment method','Đổi phương thức thanh toán');
 apply.textContent=tr('Сохранить','Save','Lưu');
 $('guestPaymentSwitchWarning').textContent=tr('Меняйте способ только если ещё не переводили деньги.','Change only if you have not transferred any money.','Chỉ đổi nếu bạn chưa chuyển tiền.');
 panel.hidden=switchOpenId!==value.id;
 toggle.disabled=switchBusy;
 toggle.setAttribute('aria-expanded',String(!panel.hidden));
 toggle.onclick=async()=>{
  if(switchBusy)return;
  if(!panel.hidden){switchOpenId=null;panel.hidden=true;toggle.setAttribute('aria-expanded','false');return;}
  switchOpenId=value.id;panel.hidden=false;toggle.setAttribute('aria-expanded','true');select.replaceChildren();apply.disabled=true;
  msg.textContent=tr('Загружаем способы оплаты…','Loading payment methods…','Đang tải phương thức thanh toán…');
  try{
   const res=await fetch(API+'cafe-guest-order?paymentOptions=1',{cache:'no-store',signal:AbortSignal.timeout(12000)});
   const options=await res.json();if(!res.ok||!options.ok)throw Error();
   if(order?.id!==value.id||switchOpenId!==value.id)return;
   const choices=value.orderType==='delivery'?['qr','sber','kaspi','cash']:['qr','cash','usd','eur','sber','kaspi','usdt'];
   for(const key of choices){
    if(key===method||(value.orderType==='delivery'&&key==='cash'&&!options.grabCod)||(['sber','kaspi','usdt'].includes(key)&&!options[key==='usdt'?'usdtRate':key]))continue;
    const item=document.createElement('option');item.value=key;item.textContent=labels[key];select.append(item);
   }
   apply.disabled=!select.options.length;
   msg.textContent=select.options.length?'':tr('Другие способы недоступны.','No other methods available.','Không có phương thức khác.');
  }catch{msg.textContent=tr('Не удалось загрузить способы оплаты.','Could not load payment methods.','Không thể tải phương thức thanh toán.');}
 };
 apply.onclick=async()=>{
  if(switchBusy||!select.value||order?.id!==value.id||guestProofState?.id===value.id&&(guestProofState.sending||guestProofState.sent))return;
  switchBusy=true;switchRevision++;apply.disabled=true;toggle.disabled=true;select.disabled=true;
  const proofButton=$('attachGuestTransferProof');if(proofButton)proofButton.disabled=true;
  msg.textContent=tr('Меняем способ оплаты…','Changing payment method…','Đang đổi phương thức…');
  try{
   const res=await fetch(API+'cafe-guest-order',{method:'POST',headers:{'content-type':'application/json'},cache:'no-store',
    signal:AbortSignal.timeout(30000),body:JSON.stringify({action:'switchPayment',orderId:value.id,requestKey:value.requestKey,method:select.value,expectedMethod:method})});
   const result=await res.json();if(!res.ok||!result.ok||result.order?.id!==value.id)throw Error(result.code||'PAYMENT_SWITCH_FAILED');
   if(order?.id!==value.id)return;
   Object.assign(value,result.order,{payment:result.payment});switchOpenId=null;guestProofState=null;ctx.updated(value);
   msg.textContent=tr('Способ оплаты изменён.','Payment method updated.','Đã đổi phương thức thanh toán.');
  }catch(e){
   msg.textContent=e.message==='PAYMENT_METHOD_UNAVAILABLE'?tr('Этот способ сейчас недоступен для данного заказа.','This payment method is unavailable for this order.','Phương thức này không khả dụng cho đơn hàng này.'):e.message==='PAYMENT_SWITCH_PROOF'?tr('Чек уже отправлен. Обратитесь на стойку.','Receipt already sent. Contact staff.','Đã gửi biên lai. Vui lòng liên hệ nhân viên.'):
    tr('Не удалось изменить способ. Проверьте заказ перед оплатой.','Could not change method. Check order before paying.','Không thể đổi. Kiểm tra đơn trước khi thanh toán.');
  }finally{
   switchBusy=false;select.disabled=false;toggle.disabled=false;apply.disabled=false;
   if(proofButton)proofButton.disabled=Boolean(guestProofState?.sending);
   void poll();
  }
 };
}
function receipt(value,ctx){const previousOrderId=order?.id;order=value;context=ctx;const {t}=ctx;
receiptDetails(value,ctx);
renderDeliveryConfirmation(value,ctx);
window.ummaOrderInbox?.publish(value,t);let reserve=$('orderReserveUntil');if(!reserve){reserve=document.createElement('p');reserve.id='orderReserveUntil';$('orderState').after(reserve);}reserve.hidden=!(value.status==='pending'&&value.paymentStatus!=='paid'&&Number.isFinite(Date.parse(value.stockReservedUntil)));if(!reserve.hidden)reserve.textContent=t('Резерв до {time}',{time:new Date(value.stockReservedUntil).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})});window.ummaOrderAlerts?.setOrder(value);
const statuses={pending:'Заказ отправлен',confirmed:'Заказ принят',preparing:'Готовится',ready:'Заказ готов',completed:value.orderType==='delivery'?'Заказ доставлен':'Заказ выдан',cancelled:'Заказ отменён'};
const deliveryState=value.status==='ready'&&({courier_assigned:'Курьер назначен',picked_up:'Курьер в пути',delivered:'Заказ доставлен'})[value.deliveryStatus];
const courierCash=value.orderType==='delivery'&&value.paymentMethod==='cash'&&!value.payment?.currency;
const waitingPayment=!courierCash&&value.paymentStatus==='pending'&&!['cancelled','completed'].includes(value.status);
renderForeignPayment(value,waitingPayment);
renderGuestProof(waitingPayment&&['qr','bank_transfer'].includes(value.paymentMethod),value,ctx);
renderPaymentSwitch(value,ctx);
$('orderState').removeAttribute('data-i18n');
$('orderState').textContent=waitingPayment?t('Ожидаем подтверждение оплаты')
 :value.preorderWaiting&&!['cancelled','completed'].includes(value.status)?t('Предзаказ · готовится к {time}',{time:new Intl.DateTimeFormat(window.ummaMenuI18n?.locale()||'ru',{timeZone:'Asia/Ho_Chi_Minh',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(value.preorderExpectedAt))})+' · '+t('Время Нячанга')
 :value.preorderExpectedAt&&value.status==='preparing'?t('Собираем предзаказ')
 :t(deliveryState||statuses[value.status]||'Заказ отправлен');
$('paymentState').textContent=t(value.status==='cancelled'?'Заказ отменён. Не оплачивайте его. Если деньги уже переведены, обратитесь в кафе.':value.paymentStatus==='paid'?'Оплачено':value.paymentStatus==='refunded'?'Возвращено':value.status==='completed'?'':value.paymentMethod==='bank_transfer'?(value.payment?.currency==='RUB'?'Ожидаем перевод в рублях':'Ожидаем подтверждение оплаты'):value.paymentMethod==='qr'?'Ожидаем оплату по QR':courierCash?'Оплата наличными курьеру при получении.':'Оплатите наличными у кассира.');
renderNumberTransfer(value,waitingPayment,t,previousOrderId);
const p=value.payment,show=value.paymentMethod==='qr'&&value.paymentStatus!=='paid'&&value.paymentStatus!=='refunded'&&!['cancelled','completed'].includes(value.status)&&p;
$('guestPayment').hidden=!show;
if(show){
 const previous=$('paymentBank').value;let chosen=previous||'vcb';try{if(!previous)chosen=localStorage.getItem('umma-payment-bank')||chosen;}catch{}
 if(!$('paymentBank').options.length)for(const [id,label] of banks){const option=document.createElement('option');option.value=id;option.textContent=label;$('paymentBank').append(option);}
 const bank=$('paymentBank');
 bank.value=banks.some(([id])=>id===chosen)?chosen:'vcb';
 bank.onchange=()=>{
  try{localStorage.setItem('umma-payment-bank',bank.value);}catch{}
  renderBankPayment();
  const openBank=$('openBank');
  if(!openBank.hidden)openBank.click();
 };
 renderBankPayment();
 $('paymentAccount').textContent=p.bankName+' · '+p.account+' · '+p.reference;
}
if(Date.now()-lastPoll>2500)void poll();
}
const grabPhotoRefreshAt=new WeakMap();
async function poll(){
 if(inFlight||!context||switchBusy)return;
 const revision=switchRevision;
 const ctx=context;
 const refreshable=ctx.receiptsToRefresh||ctx.activeReceipts;
 const now=Date.now();
 const active=refreshable().filter(receipt=>receipt.requestKey&&receipt.id&&
  (receipt.status!=='completed'||(grabPhotoRefreshAt.get(receipt)||0)<=now));
 if(!active.length)return;
 inFlight=true;
 lastPoll=Date.now();
 try{
  await Promise.all(active.map(async current=>{
   if(current.status==='completed')grabPhotoRefreshAt.set(current,now+30000);
   try{
    const r=await fetch(ctx.API+'cafe-guest-order',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'status',requestKey:current.requestKey,orderId:current.id}),cache:'no-store',signal:AbortSignal.timeout(15000)});
    const d=await r.json();
    if(!r.ok||!d.ok)throw Error();
    const update={...d.order,payment:d.payment};
    // A generic receipt status response must not erase a delivery milestone already confirmed by tracking.
    if(!update.deliveryStatus&&current.deliveryStatus)update.deliveryStatus=current.deliveryStatus;
    const currentReceipts=context?.receiptsToRefresh||context?.activeReceipts;
    if(!currentReceipts?.().includes(current)||revision!==switchRevision||switchBusy)return;
    Object.assign(current,update);
    ctx.updated(current);
   }catch{
    if(order===current)$('syncState').textContent=ctx.t('Не удалось обновить статус. Не оплачивайте повторно; уточните у сотрудника.');
   }
  }));
 }finally{inFlight=false;}
}
window.setInterval(()=>{if(!document.hidden)void poll();},3000);
document.addEventListener('umma:fulfillment-realtime',()=>void poll());
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void poll();});
window.ummaGuestExtras={receipt,convert,formatForeign,clearReceipt(){order=null;context=null;}};
})();
