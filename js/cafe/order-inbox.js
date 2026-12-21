/* Persistent order updates with optional sound, installed-app badge and Web Push. */
(()=>{'use strict';const storeKey='umma:order-inbox:v1';let data={states:{},messages:[],readAt:0},translate=x=>(window.ummaMenuI18n?.t||window.ummaI18n?.t||(s=>s))(x);
// Polling and push can report the same milestone hours apart.
const eventValue=value=>value==='green_delivered'?'delivered':value;
const numericOrder=value=>/^\d{1,20}$/.test(String(value??''))?String(value):null;
const messageOrder=message=>numericOrder(message.number)||String(message.orderId);
const deliveryState=state=>Boolean(state?.grabDelivery||state?.greenOrder||state?.greenStage||state?.orderType==='delivery'||['waiting_courier','courier_assigned','picked_up','delivered'].includes(state?.delivery));
const milestoneValue=(value,delivery)=>delivery&&value==='completed'?'delivered':eventValue(value);
const messageKey=(orderId,value)=>JSON.stringify([String(orderId),value]);
try{
 const saved=JSON.parse(localStorage.getItem(storeKey)||'null');
 if(saved?.states&&Array.isArray(saved.messages)){
  const states={...saved.states};
  const aliases=new Map(saved.messages.filter(m=>numericOrder(m.number)).map(m=>[String(m.orderId),numericOrder(m.number)]));
  for(const [from,to] of aliases){
   if(from===to||!states[from])continue;
   const old=states[from],current=states[to];
   states[to]=!current||Number(old._at||0)>Number(current._at||0)?{...current,...old}:{...old,...current};
   delete states[from];
  }
  const deliveryIds=new Set(saved.messages.filter(m=>['waiting_courier','courier_assigned','picked_up','delivered','green_delivered','green_picked_up'].includes(m.value)).map(m=>messageOrder(m)));
  const unique=new Map();
  for(const message of saved.messages){
   const orderId=aliases.get(String(message.orderId))||messageOrder(message);
   const value=milestoneValue(message.value,deliveryState(states[orderId])||deliveryIds.has(orderId));
   const normalized={...message,orderId,value};
   const key=messageKey(orderId,value);
   const previous=unique.get(key);
   if(!previous||message.at<previous.at)unique.set(key,normalized);
  }
  data={...saved,states,messages:[...unique.values()].sort((a,b)=>a.at-b.at)};
  localStorage.setItem(storeKey,JSON.stringify(data));
 }
}catch{}
const inboxCopy={"ru": ["Мои сообщения", "Закрыть", "Здесь появятся обновления ваших заказов."], "en": ["Order updates", "Close", "Order updates will appear here."], "vi": ["Thông báo", "Đóng", "Thông tin cập nhật đơn hàng sẽ xuất hiện ở đây."], "ko": ["주문 알림", "닫기", "주문 업데이트가 여기에 표시됩니다."], "zh": ["订单消息", "关闭", "订单更新将在此显示。"], "de": ["Bestellmeldungen", "Schließen", "Hier erscheinen Neuigkeiten zu Ihren Bestellungen."], "fr": ["Mes notifications", "Fermer", "Les mises à jour de vos commandes apparaîtront ici."], "th": ["แจ้งเตือนคำสั่งซื้อ", "ปิด", "ข้อมูลอัปเดตคำสั่งซื้อจะแสดงที่นี่"], "ms": ["Kemas kini pesanan", "Tutup", "Kemas kini pesanan anda akan muncul di sini."], "id": ["Notifikasi pesanan", "Tutup", "Pembaruan pesanan Anda akan muncul di sini."], "ar": ["إشعارات الطلبات", "إغلاق", "ستظهر تحديثات طلباتك هنا."], "pt": ["Notificações", "Fechar", "As atualizações dos seus pedidos aparecerão aqui."]};
const ui=()=>inboxCopy[document.documentElement.lang.split('-')[0]]||inboxCopy.en;
const greenStages=['booked','assigned','arrived','picked_up','delivered'];
const greenLabels={
 ru:['Курьер вызван','Курьер назначен','Курьер прибыл','Курьер забрал заказ','Заказ доставлен','Отследить доставку'],
 en:['Courier booked','Courier assigned','Courier arrived','Courier collected the order','Delivered','Track delivery'],
 vi:['Đã đặt tài xế','Đã có tài xế','Tài xế đã đến','Tài xế đã lấy hàng','Đã giao hàng','Theo dõi giao hàng'],
};
function greenTracking(value){
 if(typeof value!=='string'||!/^https:\/\/(?:[a-z0-9-]+\.)?(?:greensm\.com|xanhsm\.com)\/[a-z0-9][^\s\\]*$/i.test(value))return null;
 return new URL(value).href;
}
const labels={green_booked:'Курьер вызван',green_assigned:'Курьер назначен',green_arrived:'Курьер прибыл',green_picked_up:'Курьер забрал заказ',green_delivered:'Заказ доставлен',batch_ready_unpaid:'Блюда приготовились — оплатите предзаказ',batch_ready:'Блюда приготовились — собираем ваш предзаказ',pending:'Заказ отправлен',confirmed:'Заказ принят',preparing:'Готовится',ready:'Заказ готов',completed:'Заказ выдан',cancelled:'Заказ отменён',waiting_courier:'Ищем курьера',courier_assigned:'Курьер назначен',picked_up:'Курьер в пути',delivered:'Заказ доставлен',paid:'Оплачено',awaiting_payment:'Ожидаем подтверждение оплаты',refunded:'Возвращено'};
const host=document.getElementById('orderInboxHost'),inHub=!!host?.hasAttribute('data-in-messages');
const inPublicMenu=inHub||!!host?.closest('.customer-actions');
const inboxTitle=()=>inHub&&document.documentElement.lang.split('-')[0]==='ru'?'Уведомления':ui()[0];
const button=document.createElement('button');button.type='button';button.className='umma-inbox-button';if(!inPublicMenu)button.style.cssText='min-height:44px;padding:10px 14px;border:1px solid #cfac52;border-radius:12px;background:#007c80;color:white;font:700 14px system-ui;white-space:normal';button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','ummaOrderInboxDialog');(host||document.querySelector('header')||document.body).append(button);
function save(feedChanged=true){data.messages=data.messages.slice(-100);const ids=new Set(data.messages.map(m=>m.orderId));for(const id of Object.keys(data.states))if(!ids.has(id))delete data.states[id];try{localStorage.setItem(storeKey,JSON.stringify(data));}catch{}render(feedChanged);}
const chatCopy={
 ru:{order:'Заказ',detail:'Детали заказа',courierChat:'Чат с курьером',expand:'Показать этапы',collapse:'Скрыть этапы',timeline:'Этапы заказа',done:'Пройден',upcoming:'Впереди',
  pending:'Заказ оформлен',confirmed:'Кафе приняло заказ',preparing:'Готовится на кухне',ready:'Заказ готов',completed:'Заказ выдан',
  waiting_courier:'Ищем курьера',courier_assigned:'Курьер назначен',picked_up:'Курьер забрал заказ',delivered:'Заказ доставлен',
  cancelled:'Заказ отменён',paid:'Оплата подтверждена',awaiting_payment:'Ожидается оплата',refunded:'Оплата возвращена'},
 en:{order:'Order',detail:'Order details',courierChat:'Chat with the courier',expand:'Show stages',collapse:'Hide stages',timeline:'Order stages',done:'Complete',upcoming:'Upcoming',
  pending:'Order placed',confirmed:'Accepted by the cafe',preparing:'In the kitchen',ready:'Order ready',completed:'Order collected',
  waiting_courier:'Finding a courier',courier_assigned:'Courier assigned',picked_up:'Courier picked up the order',delivered:'Order delivered',
  cancelled:'Order cancelled',paid:'Payment confirmed',awaiting_payment:'Awaiting payment',refunded:'Payment refunded'},
 vi:{order:'Đơn hàng',detail:'Chi tiết đơn',courierChat:'Chat với tài xế',expand:'Xem các bước',collapse:'Ẩn các bước',timeline:'Các bước của đơn hàng',done:'Đã xong',upcoming:'Sắp tới',
  pending:'Đã đặt hàng',confirmed:'Quán đã nhận đơn',preparing:'Đang chuẩn bị',ready:'Đơn đã sẵn sàng',completed:'Đã nhận hàng',
  waiting_courier:'Đang tìm tài xế',courier_assigned:'Đã có tài xế',picked_up:'Tài xế đã lấy hàng',delivered:'Đã giao hàng',
  cancelled:'Đơn đã hủy',paid:'Đã xác nhận thanh toán',awaiting_payment:'Chờ thanh toán',refunded:'Đã hoàn tiền'}
};
const deliveryMilestones=['waiting_courier','courier_assigned','picked_up','delivered'];
const pickupPhotoCopy={
 ru:['Фото заказа при заборе','Фото не загрузилось. Нажмите, чтобы повторить.'],
 en:['Order photo at pickup','Photo could not load. Tap to retry.'],
 vi:['Ảnh đơn hàng khi lấy hàng','Không tải được ảnh. Nhấn để thử lại.'],
};
const deliveredPhotoCopy={
 ru:['Фото заказа при вручении','Фото не загрузилось. Нажмите, чтобы повторить.'],
 en:['Order photo at handover','Photo could not load. Tap to retry.'],
 vi:['Ảnh đơn hàng khi giao','Không tải được ảnh. Nhấn để thử lại.'],
};
// Allingo includes previously uploaded pickup photos in the final delivery event.
 // Compare the stable image path, not expiring URL signatures, and keep the
 // latest valid URL. Pickup takes precedence over a repeated handover copy.
 function grabProofPhotos(grab){return window.ummaGrabTracking?.proofPhotos(grab)||{picked_up:[],delivered:[]};}
 function grabProofMessage(grab,messages,id,copy,clock,language,stage,proofs=grabProofPhotos(grab)){
 const pickups=(Array.isArray(grab.timeline)?grab.timeline:[]).filter(event=>stage==='picked_up'?['picked_up','to_destination'].includes(event?.stage):event?.stage===stage);
 const milestone=messages.find(message=>milestoneValue(message.value,true)===stage);
 const at=pickups.map(event=>Date.parse(event.at)).filter(Number.isFinite).sort((a,b)=>a-b)[0]??milestone?.at;
 if(!Number.isFinite(at))return null;
 const urls=proofs[stage]||[];
 const row=document.createElement('li');
 row.className='connect-chat-bubble umma-grab-proof '+(stage==='picked_up'?'umma-grab-pickup-message':'umma-grab-delivered-message');
 row.dataset.direction='staff';
 row.dataset.timelineAt=String(at);
 row.dataset.proofKey=JSON.stringify([id,stage,at,language,[...urls]]);
 const text=document.createElement('strong');
 text.textContent=copy.order+' №'+id+' · '+copy[stage];
 row.append(text);
 const labels=stage==='picked_up'?pickupPhotoCopy:deliveredPhotoCopy;
 const [label,error]=labels[language]||labels.en;
 const gallery=document.createElement('div');
 gallery.className='umma-grab-proof-grid';
 gallery.dataset.count=String(urls.length);
 for(const url of urls){
  const attachment=window.ummaConnectMedia?.inlineAttachment('photo',label,()=>url,error,{eager:true});
  if(attachment)gallery.append(attachment);
 }
 if(gallery.childElementCount)row.append(gallery);
 const meta=document.createElement('div');
 meta.className='connect-message-meta';
 const time=document.createElement('small');
 time.textContent=clock.format(at);
 meta.append(time);
 row.append(meta);
 return {row,at};
}
function orderProgress(messages,state,receipt,copy,greenCopy,language){
 const events=new Map(messages.map(message=>[eventValue(message.value),message.at]));
 const cancelled=state.status==='cancelled'||events.has('cancelled');
 const cancelledAt=events.get('cancelled');
 if(cancelledAt!==undefined){
  for(const [key,at] of events)if(key!=='refunded'&&at>cancelledAt)events.delete(key);
 }
 const grab=state.grabDelivery||receipt?.grabDelivery;
 const grabEvents=new Map();
 if(grab){
  const history=Array.isArray(grab.timeline)?grab.timeline:[];
  const canonical=stage=>({to_pickup:'assigned',to_destination:'picked_up',at_destination:'picked_up'})[stage]||stage;
  for(const event of history){
   if(!/^[a-z0-9_]{1,60}$/.test(event?.status||'')||!event.stage||event.stage==='update')continue;
   const stage=canonical(event.stage),key='grab_'+stage;
   const prior=grabEvents.get(key);
   if(!prior||Date.parse(event.at)<Date.parse(prior.at))grabEvents.set(key,{...event,stage,images:[]});
  }
  if(grab.stage&&grab.stage!=='update'){
   const stage=canonical(grab.stage),key='grab_'+stage;
   if(!grabEvents.has(key))grabEvents.set(key,{stage});
  }
  for(const [key,event] of grabEvents)events.set(key,Date.parse(event.at));
 }
 const green=!grab&&(state.greenOrder===true||greenStages.includes(state.greenStage)||
  greenStages.some(stage=>events.has('green_'+stage)));
 const delivery=Boolean(grab)||green||(state.orderType||receipt?.orderType||receipt?.order_type)==='delivery'||
  deliveryMilestones.some(key=>events.has(key)||state.delivery===key);
 const stages=['pending','confirmed','preparing','ready'];
 if(grab)stages.push(...grabEvents.keys());
 else if(green)stages.push('green_booked','green_picked_up','delivered');
 else if(delivery)stages.push('courier_assigned','picked_up','delivered');
 else stages.push('completed');

 const reached=new Set(events.keys());
 if(!cancelled){
  reached.add(state.status).add(state.delivery).add(state.payment);
  if(state.greenStage)reached.add(eventValue('green_'+state.greenStage));
 }
 // A completed in-house delivery has been handed over. Older receipts can record
 // completion before the separate delivery status reaches the inbox.
 if(!cancelled&&delivery&&!green&&reached.has('completed'))reached.add('delivered');
 if(reached.has('green_assigned')||reached.has('green_arrived'))reached.add('green_booked');
 const lastReached=stages.findLastIndex(key=>reached.has(key));
 const finished=cancelled||state.status==='completed'||reached.has('completed')||reached.has('delivered')||
  ['delivered','returned'].includes(grab?.stage);
 const findingCourier=!finished&&!grab&&!green&&lastReached===stages.indexOf('ready')&&reached.has('waiting_courier');
 if(findingCourier)stages[lastReached+1]='waiting_courier';
 const current=findingCourier?'waiting_courier':stages[lastReached];
 const text=key=>{
  const event=grabEvents.get(key);
  if(event) return event.stage==='update'&&event.label?event.label:window.ummaGrabTracking?.title(event.stage,language)||'Grab Express';
  return key==='green_booked'?greenCopy[0]:key==='green_picked_up'?greenCopy[3]:copy[key];
 };
 const greenStatus=greenCopy[greenStages.indexOf(state.greenStage)];
 const status=cancelled?copy.cancelled:reached.has('delivered')?copy.delivered:
  greenStatus||(reached.has('completed')?copy.completed:text(current)||copy.pending);
 return {events,reached,stages,lastReached,current,finished,cancelled,text,status,grabEvents};
}
function orderTimeline(messages,state,receipt,copy,greenCopy,clock,id,language){
 const {events,reached,stages,lastReached,current,finished,cancelled,text,status,grabEvents}=orderProgress(messages,state,receipt,copy,greenCopy,language);
 const payment=reached.has('paid')||reached.has('refunded')?'paid':'awaiting_payment';
 const showPayment=payment==='paid'||(!finished&&['pending','awaiting_payment'].includes(state.payment));
 const paymentAt=events.get('paid');
 const paymentAfter=Math.max(0,Math.min(lastReached,stages.indexOf('ready'),
  paymentAt===undefined?1:stages.findLastIndex(key=>events.get(key)<=paymentAt)));
 const timeline=document.createElement('ol');
 timeline.id='umma-order-stages-'+id;
 timeline.className='umma-order-stages';
 timeline.setAttribute('role','list');
 timeline.setAttribute('aria-label',copy.timeline);

 function addStep(key,kind,at){
  const row=document.createElement('li');
  row.className='umma-order-stage';
  row.dataset.stage=key;
  row.dataset.state=kind;
  if(kind==='current'||kind==='cancelled')row.setAttribute('aria-current','step');
  const marker=document.createElement('span');
  marker.className='umma-order-stage-marker';
  if(kind==='done')marker.textContent='✓';
  if(kind==='cancelled')marker.textContent='×';
  if(kind==='done'||kind==='upcoming'){
   marker.setAttribute('role','img');
   marker.setAttribute('aria-label',copy[kind]);
  }else marker.setAttribute('aria-hidden','true');
  const name=document.createElement('span');
  name.className='umma-order-stage-name';
  name.textContent=text(key);
  row.append(marker,name);
  if(Number.isFinite(at)){
   const time=document.createElement('time');
   const date=new Date(at);
   time.dateTime=date.toISOString();
   time.title=date.toLocaleString(clock.resolvedOptions().locale);
   time.textContent=clock.format(date);
   row.append(time);
  }
  // Grab photo proofs appear only in their individual chronological chat messages.
  timeline.append(row);
 }

 const addPayment=()=>addStep(payment,payment==='paid'?'done':'upcoming',paymentAt);
 if(showPayment&&lastReached===-1)addPayment();
 for(const [index,key] of stages.entries()){
  if(!finished||index<=lastReached){
   const kind=!finished&&key===current?'current':index<=lastReached?'done':'upcoming';
   addStep(key,kind,events.get(key));
  }
  if(showPayment&&index===paymentAfter&&lastReached>=0)addPayment();
 }
 if(cancelled)addStep('cancelled','cancelled',events.get('cancelled'));
 if(reached.has('refunded'))addStep('refunded','done',events.get('refunded'));
 return {timeline,status,finished,cancelled};
}
// The chat refreshes its DOM when messages arrive, so keep disclosure state on the thread.
let stagePreferences=new WeakMap();
let grabContactControls=new WeakMap();
let findPhotoReceipt;
let photoCache=new Map();
let orderPhotoViewer;
const photoStages={picked_up:'pickup',delivered:'handover'};
let courierChatSummaries=new Map();
function renderCourierChip(button){
 const summary=courierChatSummaries.get(button.dataset.courierChatOrder);
 button.hidden=!button.hasAttribute('data-picked-up')&&!summary?.lastMessage;
 const count=summary?.unread||0;
 const badge=button.querySelector('.messages-unread');
 const preview=button.querySelector('.umma-order-courier-preview');
 const text=summary?.lastMessage?window.ummaDeliveryChat?.previewText(summary.lastMessage)||'':'';
 if(badge.textContent!==(count?String(count):''))badge.textContent=count?String(count):'';
 badge.hidden=!count;
 if(preview.textContent!==text)preview.textContent=text;
 preview.hidden=!text;
}
function updateCourierChats(threads){
 courierChatSummaries=new Map(threads.map(({id,unread,lastMessage})=>[id,{unread,lastMessage}]));
 for(const button of document.querySelectorAll('#customerChatDialog[open] [data-courier-chat-order]'))renderCourierChip(button);
}
function courierChip(receipt,label,card,list,pickedUp){
 const button=document.createElement('button');
 button.type='button';
 button.className='umma-order-courier-chat';
 button.dataset.courierChatOrder=receipt.id;
 button.toggleAttribute('data-picked-up',pickedUp);
 const title=document.createElement('span');
 title.textContent=label;
 const badge=document.createElement('span');
 badge.className='messages-unread';
 badge.setAttribute('aria-live','polite');
 const preview=document.createElement('small');
 preview.className='umma-order-courier-preview';
 preview.dir='auto';
 button.append(title,badge,preview);
 renderCourierChip(button);
 button.onclick=()=>window.ummaDeliveryChat?.open(receipt.id,button,receipt.requestKey,()=>{
  if(!list.closest('#customerChatDialog[open]'))return;
  const current=[...list.children].find(row=>row.dataset.orderId===card.dataset.orderId);
  current?.querySelector('[data-courier-chat-order]')?.focus({preventScroll:true});
 });
 return button;
}

function showStagePhotos(timeline,receipt,language){
 const rows=[...timeline.children].filter(row=>photoStages[row.dataset.stage]&&row.dataset.state!=='upcoming');
 const photos=window.ummaReceiptPhotos;
 if(!receipt||!rows.length||!photos)return;
 const phase=rows.at(-1).dataset.stage;
 const addButtons=kinds=>{
  if(!timeline.isConnected||timeline.hidden)return;
  for(const row of rows){
   const stage=row.dataset.stage;
   const kind=photoStages[stage];
   if(!kinds.has(kind)||row.querySelector('.umma-order-stage-photo'))continue;
   const button=document.createElement('button');
   button.type='button';
   button.className='umma-order-stage-photo';
   button.textContent=photos.label(language);
   button.setAttribute('aria-label',button.textContent+' · '+row.querySelector('.umma-order-stage-name').textContent);
   const card=timeline.parentElement;
   const list=card.parentElement;
   const orderId=card.dataset.orderId;
   button.onclick=()=>{
    orderPhotoViewer?.close();
    const viewer=photos.open(receipt,kind,language,()=>{
     if(orderPhotoViewer===viewer)orderPhotoViewer=null;
     if(!list.closest('#customerChatDialog[open]'))return;
     const current=[...list.children].find(item=>item.dataset.orderId===orderId);
     (current?.querySelector('[data-stage="'+stage+'"] .umma-order-stage-photo')||
      current?.querySelector('.umma-chat-order-toggle'))?.focus({preventScroll:true});
    });
    orderPhotoViewer=viewer;
   };
   row.append(button);
  }
 };

 let cached=photoCache.get(receipt.id);
 if(cached?.phase!==phase){
  cached={phase,kinds:cached?.kinds??new Set(),retryAt:0};
  photoCache.set(receipt.id,cached);
 }
 addButtons(cached.kinds);
 if(rows.every(row=>cached.kinds.has(photoStages[row.dataset.stage])))return;
 if(!cached.pending&&Date.now()>=cached.retryAt){
  cached.pending=photos.kinds(receipt).then(kinds=>{
   cached.kinds=new Set(kinds);
  }).catch(()=>{}).finally(()=>{
   cached.pending=null;
   cached.retryAt=Date.now()+15000;
  });
 }
 void cached.pending?.then(()=>addButtons(cached.kinds));
}
window.addEventListener('umma:chat-visibility',()=>{
 if(!document.getElementById('customerChatDialog')?.open)orderPhotoViewer?.close();
});
function renderChatFeed(list,openOrderId){
 if(!list)return;
 let preferences=stagePreferences.get(list);
 if(!preferences){
  preferences=new Map();
  stagePreferences.set(list,preferences);
 }
 const oldProofs=new Map();
 for(const row of list.querySelectorAll(':scope > :is(.umma-chat-order-card,.umma-chat-day,.umma-grab-pickup-message,.umma-grab-delivered-message)')){if(row.dataset.proofKey)oldProofs.set(row.dataset.proofKey,row);row.remove();}
 let targetCard;
 const language=document.documentElement.lang.split('-')[0];
 const copy=chatCopy[language]||chatCopy.en;
 const greenCopy=greenLabels[language]||greenLabels.en;
 const clock=new Intl.DateTimeFormat(language,{hour:'2-digit',minute:'2-digit'});
 const grabClock=new Intl.DateTimeFormat(language,{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Ho_Chi_Minh'});
 const priorContacts=grabContactControls.get(list)||new Map();
 const currentContacts=new Map();
 const previousFocus=document.activeElement;
 const groups=new Map();
 for(const message of data.messages){
  if(!groups.has(message.orderId))groups.set(message.orderId,[]);
  groups.get(message.orderId).push(message);
 }
 const deliveryReceipts=new Map((window.ummaCourierReceipts?.()||[]).map(receipt=>[String(receipt.orderNumber),receipt]));
 for(const id of deliveryReceipts.keys())if(!groups.has(id))groups.set(id,[]);
 for(const id of preferences.keys())if(!groups.has(id))preferences.delete(id);
 const chatMessages=[...list.children].map(row=>({row,at:Date.parse(row.dataset.createdAt)}));
 const pickupMessages=[];
 const orders=[...groups].map(([id,messages])=>{
  const receipt=deliveryReceipts.get(id)||findPhotoReceipt?.(id);
  const receiptTime=Date.parse(receipt?.createdAt||receipt?.created_at);
  const placedAt=messages.find(message=>message.value==='pending')?.at??
   (Number.isFinite(receiptTime)?receiptTime:undefined);
  return {id,messages,receipt,placedAt,at:placedAt??messages[0]?.at??0};
 }).sort((a,b)=>a.at-b.at);
 for(const {id,messages,receipt,placedAt,at} of orders){
  const state={status:receipt?.status,delivery:receipt?.deliveryStatus,payment:receipt?.paymentStatus,...data.states[id]};
  const grab=state.grabDelivery||receipt?.grabDelivery;
  if(grab){
   const proofs=grabProofPhotos(grab);
   for(const stage of ['picked_up','delivered']){
    const proof=grabProofMessage(grab,messages,id,copy,grabClock,language,stage,proofs);
    if(proof){const key=proof.row.dataset.proofKey;const existing=oldProofs.get(key);if(existing)proof.row=existing;pickupMessages.push(proof);}
   }
  }
  const {timeline,status,finished,cancelled}=orderTimeline(messages,state,receipt,copy,greenCopy,grab?grabClock:clock,id,language);
  const card=document.createElement('li');
  card.className='umma-chat-order-card';
  card.dataset.orderId=id;
  if(finished)card.classList.add('umma-chat-order-card--finished');
  if(cancelled)card.classList.add('umma-chat-order-card--cancelled');

  const header=document.createElement('div');
  header.className='umma-chat-order-header';
  const title=document.createElement('strong');
  title.textContent=copy.order+' №'+(messages.at(-1)?.number||id);
  const statusLine=document.createElement('span');
  statusLine.className='umma-chat-order-status';
  statusLine.textContent=status;
  header.append(title,statusLine);

  const detail=document.createElement('button');
  detail.type='button';
  detail.className='umma-chat-order-action';
  detail.textContent=copy.detail;
  detail.onclick=()=>window.dispatchEvent(new CustomEvent('umma:open-specific-order',{detail:{orderId:id}}));
  const actions=[detail];
  const trackingUrl=!cancelled&&(grab?(!finished?window.ummaGrabTracking?.customerTrackingLink(grab):window.ummaGrabTracking?.trackingLink(grab)):greenTracking(state.trackingUrl));
  if(grab&&!cancelled)statusLine.textContent=window.ummaGrabTracking?.title(grab.stage,language)||status;
  if(trackingUrl){
   const tracking=document.createElement('a');
   tracking.className='umma-chat-order-action';
   tracking.textContent=grab?window.ummaGrabTracking.trackLabel(language):greenCopy[5];
   tracking.href=trackingUrl;
   if(new URL(trackingUrl,document.baseURI).origin!==location.origin)tracking.target='_blank';
   tracking.rel='noopener noreferrer';
   actions.push(tracking);
  }

  const pickupStage=timeline.querySelector('[data-stage="picked_up"]:not([data-state="upcoming"])');
  const courier=!grab&&!cancelled&&receipt?.dispatchMode==='inhouse'&&receipt?.id&&receipt.requestKey
   ?courierChip(receipt,copy.courierChat,card,list,!!pickupStage):null;
  if(grab&&!finished&&!cancelled){
   const key=JSON.stringify([id,grab.shareKey,grab.stage,trackingUrl,language]);
   const contact=priorContacts.get(key)||window.ummaGrabTracking?.contactButton(grab,language);
   if(contact){currentContacts.set(key,contact);actions.push(contact);}
  }
  const selected=id===openOrderId;
  if(selected)targetCard=card;
  const toggle=document.createElement('button');
  toggle.type='button';
  toggle.className='umma-chat-order-toggle';
  toggle.setAttribute('aria-controls',timeline.id);
  card.append(header,toggle,timeline,...actions);
  const showStages=expanded=>{
   if(courier){
    if(expanded&&pickupStage)pickupStage.append(courier);
    else card.insertBefore(courier,timeline);
   }
   toggle.setAttribute('aria-expanded',String(expanded));
   toggle.textContent=expanded?copy.collapse:copy.expand;
   timeline.hidden=!expanded;
   for(const action of actions)action.hidden=!expanded;
   if(!grab&&expanded&&card.isConnected)showStagePhotos(timeline,receipt,language);
  };
  if(!finished&&receipt&&!preferences.has(id))preferences.set(id,true);
  showStages(preferences.get(id)??(selected||!finished));
  toggle.onclick=()=>{
   const expanded=timeline.hidden;
   preferences.set(id,expanded);
   showStages(expanded);
  };
  // Order updates belong in the chronological chat stream, never in a pinned footer.
  if(Number.isFinite(placedAt))card.dataset.timelineAt=String(placedAt);
  const nextMessage=chatMessages.find(message=>message.at>at);
  list.insertBefore(card,nextMessage?.row??null);
  if(!grab&&!timeline.hidden)showStagePhotos(timeline,receipt,language);
 }
 const chronological=[...list.children].map(row=>({
  row,at:row.dataset.timelineAt===undefined?Date.parse(row.dataset.createdAt):Number(row.dataset.timelineAt),
 }));
 for(const {row,at} of pickupMessages.sort((a,b)=>a.at-b.at)){
  const next=chronological.find(entry=>entry.at>at);
  list.insertBefore(row,next?.row??null);
 }
 grabContactControls.set(list,currentContacts);
 if(previousFocus?.isConnected&&previousFocus.closest('.umma-grab-contact'))previousFocus.focus({preventScroll:true});
 renderChatDays(list,language);
 if(inHub&&list.closest('#customerChatDialog[open]'))markChatRead();
 return targetCard;
}
function renderChatDays(list,language){
 const currentYear=new Date().getFullYear();
 const dayLabel=new Intl.DateTimeFormat(language,{day:'numeric',month:'long'});
 const fullDateLabel=new Intl.DateTimeFormat(language,{dateStyle:'long'});
 let previousDay;
 for(const row of [...list.children]){
  const at=row.dataset.timelineAt===undefined?Date.parse(row.dataset.createdAt):Number(row.dataset.timelineAt);
  if(!Number.isFinite(at))continue;
  const date=new Date(at);
  const year=date.getFullYear();
  const day=[year,String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
  if(day===previousDay)continue;
  previousDay=day;
  const divider=document.createElement('li');
  divider.className='umma-chat-day';
  const label=document.createElement('time');
  label.dateTime=day;
  label.textContent=(year===currentYear?dayLabel:fullDateLabel).format(date);
  divider.append(label);
  list.insertBefore(divider,row);
 }
}
function markChatRead(){
 if(document.hidden)return;
 const latest=data.messages.at(-1)?.at;
 if(!(latest>data.readAt))return;
 data.readAt=latest;
 // Refresh the counters without rebuilding the order cards that just rendered.
 save(false);
}
document.addEventListener('visibilitychange',()=>{
 if(inHub&&document.getElementById('customerChatDialog')?.open)markChatRead();
});
function render(feedChanged=true){
 if(feedChanged)window.dispatchEvent(new Event('umma:order-feed-change'));
 const list=document.querySelector('dialog[data-umma-inbox][open] .umma-inbox-orders');
 if(list)renderOrders(list);
 const unread=data.messages.filter(m=>m.at>data.readAt).length;
 window.ummaOrderAlerts?.badge(unread);
 button.textContent=(inPublicMenu?'':'🔔 ')+inboxTitle()+(unread&&!inHub?' · '+unread:'');
 if(inHub){
  button.dataset.unread=String(unread);
  window.dispatchEvent(new Event('umma:messages-count'));
 }
}
function publish(order,t=null){
 if(t)translate=t;
 const number=numericOrder(order.orderNumber)||numericOrder(order.number)||'';
 const id=number||String(order.id||'');
 if(!id)return;
 const at=Date.parse(order.eventAt)||Date.now();
 const event=order.eventId;
 data.events=data.events||[];
 if(event&&data.events.includes(event))return;
 const old=data.states[id];
 const next={
  grabDelivery:order.grabDelivery===undefined?old?.grabDelivery:order.grabDelivery,
  greenStage:order.greenSmStage===undefined?old?.greenStage:order.greenSmStage,
  greenOrder:order.isGreenSm===undefined?old?.greenOrder:order.isGreenSm,
  trackingUrl:order.greenSmTrackingUrl===undefined?old?.trackingUrl:greenTracking(order.greenSmTrackingUrl),
  status:order.status||order.orderStatus||old?.status,
  payment:order.paymentStatus??old?.payment,
  delivery:order.deliveryStatus||order.state||old?.delivery,
  preorder:order.preorderWaiting??old?.preorder,
  orderType:order.orderType||old?.orderType,
  _at:at,
 };
 const changes=[];
 if(next.greenStage!==old?.greenStage&&greenStages.includes(next.greenStage))changes.push('green_'+next.greenStage);
 const batchReady=event?order.changes?.preorder==='batch_ready':old?.preorder===true&&next.preorder===false;
 if(batchReady)changes.push(next.status==='pending'&&next.payment!=='paid'?'batch_ready_unpaid':'batch_ready');
 for(const key of ['status','payment','delivery']){
  const value=event?order.changes?.[key]:next[key];
  if(value&&labels[value]&&(event||value!==old?.[key])&&(key!=='payment'||['paid','refunded'].includes(value)))changes.push(value);
 }
 const isDelivery=deliveryState(next)||deliveryState(old);
 const known=new Set(data.messages.filter(m=>messageOrder(m)===id).map(m=>milestoneValue(m.value,isDelivery)));
 let added=0;
 for(const value of changes){
  const milestone=milestoneValue(value,isDelivery);
  if(known.has(milestone))continue;
  known.add(milestone);
  data.messages.push({orderId:id,number,value:milestone,at});
  added++;
 }
 const stateChanged=!old||Object.keys(next).some(key=>key!=='_at'&&JSON.stringify(next[key])!==JSON.stringify(old[key]));
 if(!old||at>=(old._at||0))data.states[id]=next;
 if(event)data.events=[...data.events,event].slice(-200);
 data.messages.sort((a,b)=>a.at-b.at);
 const shouldSound=old&&added>0&&at>data.readAt;
 if(stateChanged||added||event)save();
 if(shouldSound)window.ummaOrderAlerts?.sound();
}
const orderStages=['pending','confirmed','preparing','ready','completed'];
const deliveryStates=['waiting_courier','courier_assigned','picked_up','delivered'];
const shortLabels={
 ru:['Отправка','Принят','Кухня','Готов','Курьер','Выдан','Вручён','Отменён'],
 en:['Sent','Accepted','Cooking','Ready','Courier','Pickup','Delivered','Cancelled'],
 vi:['Đã gửi','Đã nhận','Đang nấu','Đã xong','Tài xế','Đã lấy','Đã giao','Đã hủy']
};
const inTransit={ru:'В пути',en:'On the way',vi:'Đang giao'};
const stageKeys=['pending','confirmed','preparing','ready','picked_up','completed','delivered','cancelled'];
let inboxHistory=false;
const inboxStyles=`
.umma-chat-order-card .grab-gallery{display:flex;flex-wrap:wrap;gap:8px;grid-column:2/-1;margin-top:4px}
.umma-chat-order-card .grab-gallery img{display:block;width:84px;height:68px;object-fit:cover;border-radius:8px}
.umma-chat-order-card .umma-grab-contact[hidden]{display:none}
.umma-chat-order-card .umma-grab-contact>div{display:flex;flex-wrap:wrap;gap:6px}

.umma-inbox-event{list-style:none;margin:0 0 10px}.umma-inbox-event-button{width:100%;display:grid;gap:7px;text-align:left;background:#fff;border:1px solid #c9e2df;border-radius:18px;padding:15px;color:#153b39;cursor:pointer;font:inherit}.umma-inbox-event-button strong{font-size:15px}.umma-inbox-event-button time{font-size:12px;color:#647c7a}.umma-inbox-event-hint{color:#078f91;font-weight:700;font-size:13px}.umma-inbox-event-button:focus-visible{outline:3px solid #0aa3a4;outline-offset:2px}

.umma-inbox-tabs{display:flex;gap:8px;margin-bottom:12px}.umma-inbox-tabs button{flex:1;min-height:42px;border:1px solid #b9d8d4;border-radius:14px;background:#fff;color:#164d4b;font-weight:700}.umma-inbox-tabs button[aria-selected=true]{background:var(--umma-brand-primary);color:#fff;border-color:#0aa3a4;text-shadow:var(--umma-brand-light-label-shadow)}
.umma-inbox-meta{font-size:12px;color:#637b79;font-weight:500;white-space:nowrap}.umma-inbox-order{grid-template-columns:minmax(0,1fr)!important;gap:10px!important}.umma-inbox-order-head{display:flex;align-items:center;justify-content:space-between;gap:8px}.umma-inbox-orders:empty{display:none}

/* The order list scrolls beneath an opaque, stationary heading. */
dialog.umma-inbox-fixed-header{display:flex;flex-direction:column;overflow:hidden;max-height:calc(100dvh - 120px);padding:0!important}
dialog.umma-inbox-fixed-header:not([open]){display:none}
dialog.umma-inbox-fixed-header>.checkout-header{position:relative;top:auto;flex:0 0 auto;z-index:5;background:#f4faf9;isolation:isolate;border-radius:20px 20px 0 0;padding:16px 20px;box-shadow:0 2px 8px #153b3910}
dialog.umma-inbox-fixed-header>.checkout-header .customer-heading-copy{min-width:0}
dialog.umma-inbox-fixed-header>.checkout-header h2{margin:0;max-width:none}
dialog.umma-inbox-fixed-header #ummaOrderInboxTitle:focus{outline:none}
dialog.umma-inbox-fixed-header>.checkout-body{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;padding:16px 20px 24px;scrollbar-gutter:stable}
.umma-inbox-orders,.umma-inbox-stages{list-style:none;margin:0;padding:0}
.umma-inbox-order{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:start;gap:6px;padding:12px 0;border-bottom:1px solid #d9e8e4}
.umma-inbox-number{font-size:12px;line-height:20px;color:#153b39;white-space:nowrap}
.umma-inbox-stages{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr)}
.umma-inbox-stage{position:relative;display:grid;justify-items:center;align-content:start;gap:4px;color:#51686a;font-size:clamp(10px,2.7vw,12px);line-height:1.15;text-align:center;overflow-wrap:anywhere}
.umma-inbox-stage:not(:first-child)::before{content:'';position:absolute;inset-inline-end:50%;top:9px;width:100%;height:2px;background:#cfdfdc}
.umma-inbox-stage.is-done::before,.umma-inbox-stage[aria-current]::before{background:#71b9af}
.umma-inbox-dot{position:relative;z-index:1;display:grid;place-items:center;box-sizing:border-box;width:20px;height:20px;border:2px solid #c3d7d3;border-radius:50%;background:#f4faf9;font:700 12px system-ui}
.umma-inbox-stage.is-done .umma-inbox-dot{border-color:#087970;background:#087970;color:white}
.umma-inbox-stage[aria-current]{color:#005d57;font-weight:700}
.umma-inbox-stage[aria-current]:not(.is-done) .umma-inbox-dot{border-color:#087970;color:#087970}
.umma-inbox-stage.is-cancelled{color:#a12b39;font-weight:700}
.umma-inbox-stage.is-cancelled .umma-inbox-dot{border-color:#bd4653;background:#fff0f1}
`;

function renderOrders(list){
 const language=document.documentElement.lang.split('-')[0];
 const groups=new Map();
 for(const message of data.messages){
  const group=groups.get(message.orderId)||{number:message.orderId,values:new Set(),messages:[]};
  if(message.number)group.number=message.number;
  group.values.add(message.value);
  group.messages.push(message);
  groups.set(message.orderId,group);
 }
 const fragment=document.createDocumentFragment();
 let visible=0;
 const dateLabel=at=>new Date(at).toLocaleString(language,{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
 const openOrder=id=>window.dispatchEvent(new CustomEvent('umma:open-specific-order',{detail:{orderId:String(id)}}));
 for(const [id,group] of [...groups].sort((a,b)=>Math.max(...b[1].messages.map(m=>m.at))-Math.max(...a[1].messages.map(m=>m.at)))){
  const state=data.states[id],values=group.values;
  if(state?.status)values.add(state.status);
  if(state?.delivery)values.add(state.delivery);
  const finished=values.has('cancelled')||values.has('completed')||values.has('delivered')||values.has('green_delivered')||state?.greenStage==='delivered';
  if(finished!==inboxHistory)continue;
  for(const message of [...group.messages].reverse()){
   visible++;
   const item=document.createElement('li');item.className='umma-inbox-event';
   const action=document.createElement('button');action.type='button';action.className='umma-inbox-event-button';
   const title=document.createElement('strong');title.textContent='№'+group.number+' · '+translate(labels[message.value]||message.value);
   const date=document.createElement('time');date.dateTime=new Date(message.at).toISOString();date.textContent=dateLabel(message.at);
   const hint=document.createElement('span');hint.className='umma-inbox-event-hint';hint.textContent=({ru:'Посмотреть заказ ›',en:'View order ›',vi:'Xem đơn hàng ›'}[language]||'View order ›');
   action.append(title,date,hint);action.onclick=()=>openOrder(id);
   item.append(action);fragment.append(item);
  }
 }
 list.replaceChildren(fragment);list.hidden=visible===0;
 const empty=list.parentElement.querySelector('.umma-inbox-empty');
 if(empty){empty.hidden=visible>0;empty.textContent=visible?'':inboxHistory?({ru:'Нет завершённых уведомлений.',en:'No completed updates.',vi:'Chưa có thông báo hoàn tất.'}[language]||'No completed updates.'):ui()[2];}
}

function open(){
 if(inHub&&window.ummaCustomerConnect?.open){
  window.dispatchEvent(new Event('umma:open-cafe-chat'));
  return window.ummaCustomerConnect.open();
 }
 if(document.querySelector('dialog[data-umma-inbox][open]'))return;
 const dialog=document.createElement('dialog');
 dialog.dataset.ummaInbox='';
 dialog.id='ummaOrderInboxDialog';
 dialog.setAttribute('aria-labelledby','ummaOrderInboxTitle');
 dialog.style.cssText='box-sizing:border-box;width:min(94vw,560px);max-height:80vh;border:1px solid #cfac52;border-radius:20px;padding:14px;color:#153b39;background:#f4faf9';
 const styles=document.createElement('style');
 styles.textContent=inboxStyles;
 const close=document.createElement('button');
 close.type='button';
 close.textContent='✕';
 close.setAttribute('aria-label',ui()[1]);
 close.style.cssText='float:inline-end;width:44px;height:44px;min-height:44px;border:1px solid #c8dbd8;border-radius:12px;background:white;color:#145354';
 close.onclick=()=>dialog.close();
 const heading=document.createElement('h2');
 heading.id='ummaOrderInboxTitle';
 heading.textContent=inboxTitle();
 heading.style.cssText='margin:0 48px 0 0;min-height:44px;display:grid;align-items:center;font-size:1.25rem';
 const empty=document.createElement('p');empty.className='umma-inbox-empty';
 empty.textContent=ui()[2];
 const tabs=document.createElement('div');tabs.className='umma-inbox-tabs';tabs.setAttribute('role','tablist');
 const tabLabels=({ru:['Активные','История'],en:['Active','History'],vi:['Đang xử lý','Lịch sử']})[document.documentElement.lang.split('-')[0]]||['Active','History'];
 for(let i=0;i<2;i++){const tab=document.createElement('button');tab.type='button';tab.textContent=tabLabels[i];tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(inboxHistory===Boolean(i)));tab.onclick=()=>{inboxHistory=Boolean(i);for(const item of tabs.children)item.setAttribute('aria-selected',String(item===tab));renderOrders(list);};tabs.append(tab);}
 const list=document.createElement('ol');
 list.className='umma-inbox-orders';
 list.setAttribute('role','list');
 const brandTemplate=document.getElementById('customerHeadingTemplate');
 if(inPublicMenu&&brandTemplate){
  const header=document.createElement('div');
  header.className='checkout-header';
  dialog.classList.add('customer-section');
  dialog.setAttribute('closedby','closerequest');
  dialog.removeAttribute('style');
  close.className='close';
  close.removeAttribute('style');
  heading.tabIndex=-1;
  const brandHeading=brandTemplate.content.firstElementChild.cloneNode(true);
  heading.removeAttribute('style');
  brandHeading.querySelector('.customer-heading-copy').append(heading);
  header.append(brandHeading);
  dialog.classList.add('umma-inbox-fixed-header');
  const body=document.createElement('div');
  body.className='checkout-body';
  body.append(tabs,empty,list);
  if(window.ummaOrderAlerts?.controls)body.append(window.ummaOrderAlerts.controls);
  dialog.append(styles,header,body);
 }else{
  dialog.append(styles,close,heading,tabs,empty,list);
  if(window.ummaOrderAlerts?.controls)dialog.append(window.ummaOrderAlerts.controls);
 }
 document.body.append(dialog);
 dialog.addEventListener('close',()=>{
  const controls=window.ummaOrderAlerts?.controls;
  if(controls&&dialog.contains(controls))(document.getElementById('syncState')?.parentNode||document.body).append(controls);
  const focus=document.activeElement;
  dialog.remove();
  if(inHub&&!document.querySelector('dialog[data-umma-inbox][open]')){
   if(focus===document.body||dialog.contains(focus)){
    document.getElementById('customerMessagesButton')?.focus({preventScroll:true});
   }
   window.dispatchEvent(new Event('umma:order-inbox-visibility'));
  }
 });
 if(inPublicMenu&&brandTemplate){
  dialog.show();
  heading.focus({preventScroll:true});
  if(inHub)window.dispatchEvent(new Event('umma:order-inbox-visibility'));
 }else dialog.showModal();
 data.readAt=Math.max(Date.now(),...data.messages.map(m=>m.at));
 save();
}
button.onclick=()=>{if(window.ummaCustomerConnect?.open)window.ummaCustomerConnect.open();else open();};
if(inHub){button.hidden=true;button.setAttribute('aria-hidden','true');}
window.addEventListener('umma-menu:languagechange',render);window.ummaOrderInbox={publish,open,renderChatFeed,updateCourierChats,photoReceipt(find){findPhotoReceipt=find;},reset(){orderPhotoViewer?.close();photoCache=new Map();stagePreferences=new WeakMap();grabContactControls=new WeakMap();data={states:{},messages:[],readAt:0};save();document.querySelector('dialog[data-umma-inbox]')?.close();}};render();
})();

