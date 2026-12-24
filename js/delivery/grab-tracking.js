(()=>{
 'use strict';
 const style=document.createElement('style');
 style.textContent='.umma-grab-staff{width:100%;min-width:0;flex:1 1 100%;box-sizing:border-box}.umma-grab-staff p{overflow-wrap:anywhere;margin:4px 0}.umma-grab-staff-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.umma-grab-staff-actions .kitchen-action{box-sizing:border-box;width:100%;min-width:0;min-height:38px;margin:0;padding:7px 8px;white-space:normal;overflow-wrap:anywhere;text-align:center;line-height:1.2}.umma-grab-staff-actions > :first-child{grid-column:1/-1}.umma-grab-staff-actions [role=status]:empty{display:none}';
 document.head.append(style);
 const stages={
  booking:['Заказываем курьера','Requesting a courier','Đang đặt tài xế'],
  booked:['Курьер вызван','Courier requested','Đã gọi tài xế'],
  assigned:['Курьер назначен','Courier assigned','Đã có tài xế'],
  to_pickup:['Курьер едет в кафе','Courier heading to the cafe','Tài xế đang đến quán'],
  to_destination:['Курьер едет к вам','Courier heading to you','Tài xế đang đến chỗ bạn'],
  at_destination:['Курьер на месте','Courier has arrived','Tài xế đã đến nơi'],
  pickup_retry:['Сбой при заборе заказа','Pickup attempt unsuccessful','Chưa lấy được hàng'],
  handover_retry:['Сбой при вручении','Delivery attempt unsuccessful','Chưa giao được hàng'],
  returned:['Заказ возвращён в кафе','Returned to the cafe','Đã hoàn về quán'],
  update:['Обновление доставки','Delivery update','Cập nhật giao hàng'],
  arrived:['Курьер у кафе','Courier at the cafe','Tài xế đã đến quán'],
  picked_up:['Курьер забрал заказ','Courier picked up the order','Tài xế đã lấy hàng'],
  delivered:['Доставлено','Delivered','Đã giao hàng'],
  returning:['Заказ возвращается в кафе','Returning to the cafe','Đang hoàn về quán'],
  cancelled:['Вызов отменён','Booking cancelled','Đã hủy đặt tài xế'],
  failed:['Требуется помощь стойки','The cafe needs to assist','Cần quán hỗ trợ'],
  review:['Стойка проверяет вызов','The cafe is checking the booking','Quán đang kiểm tra đơn giao'],
 };
 function localize(values,locale='ru'){
  const code=String(locale).toLowerCase().slice(0,2);
  return values[code==='ru'?0:code==='vi'?2:1];
 }
 function title(stage,locale){
  return Object.hasOwn(stages,stage)?localize(stages[stage],locale):'Grab Express';
 }
 function carrierLink(value){
  if(typeof value!=='string'||value.length>1000)return null;
  try{
   const url=new URL(value);
   return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&url.pathname!=='/'&&
    (url.hostname==='grab.com'||url.hostname.endsWith('.grab.com')||url.hostname==='grb.to')?url.href:null;
  }catch{return null;}
 }
 function allingoLink(value){
  return typeof value==='string'&&/^https:\/\/business\.allingo\.vn\/track\/ALG-[a-z0-9-]{4,40}$/i.test(value)?value:null;
 }
 function photoLink(value){
  if(typeof value!=='string'||value.length>2048)return null;
  try{
   const url=new URL(value);
   return url.protocol==='https:'&&!url.username&&!url.password&&!url.port&&url.pathname!=='/'&&
    (url.hostname==='cdn.allingo.vn'||url.hostname==='allingo.s3.ap-southeast-1.amazonaws.com'||url.hostname.endsWith('.grab.com')||url.hostname.endsWith('.grabtaxi.com'))?url.href:null;
  }catch{return null;}
 }
 function proofPhotos(grab){
  const history=Array.isArray(grab?.timeline)?grab.timeline:[];
  const pickup=new Map(),delivered=new Map();
  for(const event of history){
   const target=['picked_up','to_destination'].includes(event?.stage)?pickup:event?.stage==='delivered'?delivered:null;
   if(!target)continue;
   for(const raw of Array.isArray(event.images)?event.images:[]){
    const url=photoLink(raw);
    if(!url)continue;
    const parsed=new URL(url);
    target.set(parsed.origin+parsed.pathname,url);
   }
  }
  for(const key of pickup.keys()){if(delivered.has(key))pickup.set(key,delivered.get(key));delivered.delete(key);}
  return {picked_up:[...pickup.values()],delivered:[...delivered.values()]};
 }
 function renderDetails(data,locale){
  const frame=document.getElementById('grabAllingoMap');
  const panel=document.getElementById('grabTimeline');
  const page=document.querySelector('.tracking');
  if(!frame||!panel||!page)return false;
  page.classList.add('tracking--grab');
  const embed=null; // Never embed the full provider portal in the UMMA customer view.
  frame.hidden=!embed;
  frame.title=localize(['Карта доставки Allingo','Allingo delivery map','Bản đồ giao hàng Allingo'],locale);
  if(embed&&frame.getAttribute('src')!==embed)frame.src=embed;
  if(!embed)frame.removeAttribute('src');
  const events=Array.isArray(data?.timeline)?data.timeline.filter(event=>event.stage!=='update'):[];
  const list=panel.querySelector('ol');
  const waiting=panel.querySelector('[data-photo-status]');
  panel.hidden=!events.length&&!data?.checkingPhotos;
  const toggle=document.getElementById('grabTimelineToggle');
  const hasMap=document.getElementById('map')?.hidden===false;
  if(toggle){
   const syncToggle=()=>{
    if(!hasMap||panel.hidden)page.classList.remove('tracking--history');
    const history=page.classList.contains('tracking--history');
    toggle.hidden=!hasMap||panel.hidden;
    toggle.setAttribute('aria-pressed',String(history));
    toggle.textContent=history?localize(['Карта','Map','Bản đồ'],locale):
     localize(['Этапы доставки','Delivery history','Lịch sử giao hàng'],locale);
   };
   toggle.onclick=()=>{
    page.classList.toggle('tracking--history');
    page.querySelector('.tracking-content').scrollTop=0;
    syncToggle();
    if(window.L)window.dispatchEvent(new Event('resize'));
   };
   syncToggle();
  }
  panel.querySelector('h2').textContent=localize(['Этапы доставки','Delivery history','Lịch sử giao hàng'],locale);
  waiting.hidden=!data?.checkingPhotos||events.some(event=>event.stage==='delivered'&&event.images?.length);
  waiting.textContent=localize(['Проверяем, добавил ли курьер фотографии.','Checking for courier photos.','Đang kiểm tra ảnh giao hàng.'],locale);
  const signature=JSON.stringify([locale,events]);
  if(list.dataset.signature===signature)return Boolean(embed);
  list.dataset.signature=signature;
  const timeFormat=new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'});
  list.replaceChildren(...events.map(event=>{
   const row=document.createElement('li');
   const name=document.createElement('strong');
   name.textContent=event.stage==='update'&&event.label?event.label:title(event.stage,locale);
   row.append(name);
   row.dataset.stage=event.stage;
   if(typeof event.at==='string'&&Number.isFinite(Date.parse(event.at))){
    const time=document.createElement('time');
    time.dateTime=event.at;
    time.textContent=timeFormat.format(new Date(event.at));
    row.append(time);
   }
   const gallery=photoGallery(event,name.textContent);
   if(gallery)row.append(gallery);
   return row;
  }));
  return Boolean(embed);
 }
 function photoGallery(event,label){
  const photos=(Array.isArray(event?.images)?event.images:[]).map(photoLink).filter(Boolean);
  if(!photos.length)return null;
  const gallery=document.createElement('div');
  gallery.className='grab-gallery';
  for(const url of photos){
   const link=document.createElement('a');
   link.href=url;link.target='_blank';link.rel='noopener noreferrer';
   const photo=document.createElement('img');
   photo.src=url;photo.alt=label;
   photo.loading='lazy';photo.referrerPolicy='no-referrer';
   link.append(photo);gallery.append(link);
  }
  return gallery;
 }
 function contactFallback(actions,view,locale,message,hasRelay=false){
  actions.textContent=message;
  const url=trackingLink(view);
  if(url){
   const link=document.createElement('a');
   link.className='umma-chat-order-action';
   link.href=url;
   link.target='_blank';
   link.rel='noopener noreferrer';
   link.textContent=localize(['Открыть доставку в Grab','Open delivery in Grab','Mở đơn giao trên Grab'],locale);
   actions.append(link);
  }
  const chat=window.ummaCustomerConnect;
  if(!hasRelay&&typeof chat?.openDraft==='function'){
   const cafe=document.createElement('button');
   cafe.type='button';
   cafe.className='umma-chat-order-action';
   cafe.textContent=localize(['Написать в кафе','Message the cafe','Nhắn cho quán'],locale);
   cafe.onclick=()=>chat.openDraft(localize(['Помогите связаться с курьером Grab по моему заказу.','Please help me contact the Grab courier for my order.','Vui lòng giúp tôi liên hệ tài xế Grab cho đơn hàng của tôi.'],locale));
   actions.append(cafe);
  }
 }
 function contactButton(view,locale,orderNumber){
  if(!['assigned','to_pickup','arrived','picked_up','to_destination','at_destination','pickup_retry','handover_retry'].includes(view.stage)||
    typeof view.shareKey!=='string'||!/^[a-f0-9]{64}$/.test(view.shareKey))return null;
  const root=document.createElement('div');
  root.className='umma-grab-contact';
  const button=document.createElement('button');
  button.type='button';
  button.className='umma-chat-order-action';
  button.textContent=localize(['Связаться с курьером Grab','Contact Grab courier','Liên hệ tài xế Grab'],locale);
  const actions=document.createElement('div');
  actions.setAttribute('aria-live','polite');
  root.append(button,actions);
  const number=/^\d{1,20}$/.test(String(orderNumber??''))?String(orderNumber):null;
  // Allingo documents driver contact lookup, not sending messages into Grab Driver.
  // This explicit cafe relay remains separate from the direct phone/SMS/Zalo actions.
  if(number){
   const relay=document.createElement('button');
   relay.type='button';relay.className='umma-chat-order-action';relay.dataset.grabRelayOrder=number;
   relay.textContent=localize(['Передать сообщение курьеру через кафе','Relay a message to the courier via the cafe','Nhắn tài xế qua quán'],locale);
   const relayHint=document.createElement('small');
   relayHint.textContent=localize(['Сообщение получит кафе, не курьер напрямую.','The cafe receives this message, not the driver directly.','Tin nhắn được gửi đến quán, không gửi trực tiếp tới tài xế.'],locale);
   relay.onclick=()=>{
    if(!root.isConnected)return;
    const chat=window.ummaCustomerConnect;
    const draft=localize([`Заказ №${number}. Для курьера Grab через кафе: `,`Order #${number}. Message for the Grab courier via the cafe: `,`Đơn hàng #${number}. Nhờ quán chuyển tin nhắn đến tài xế Grab: `],locale);
    if(typeof chat?.openDraft!=='function'||chat.openDraft(draft)===false){
     relayHint.textContent=localize(['Откройте «Сообщения» и укажите номер заказа '+number+'.','Open Messages and include order #'+number+'.','Mở Tin nhắn và ghi mã đơn #'+number+'.'],locale);
    }
   };
   root.append(relay,relayHint);
  }
  button.onclick=async()=>{
   button.disabled=true;
   actions.textContent=localize(['Загружаем контакты…','Loading contact details…','Đang tải số liên hệ…'],locale);
   try{
    const response=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-grab-dispatch?contact',{
     method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:view.shareKey}),
     cache:'no-store',signal:AbortSignal.timeout(12000),
    });
    const data=await response.json();
    if(!root.isConnected)return;
    if(!response.ok||!data.ok){
     contactFallback(actions,view,locale,response.status===404
      ?localize(['Связь по этому заказу уже недоступна.','Contact for this order is no longer available.','Không còn liên hệ được qua đơn này.'],locale)
      :localize(['Не удалось получить контакты. Попробуйте ещё раз.','Could not load contact details. Try again.','Không lấy được số liên hệ. Vui lòng thử lại.'],locale),Boolean(number));
     return;
    }
    if(typeof data.phone==='string'&&/^\+[1-9][0-9]{7,14}$/.test(data.phone)){
     actions.replaceChildren();
     const phone=data.phone;
     const options=[];
     if(/^\+84[1-9][0-9]{8,9}$/.test(phone)){
      options.push(['https://zalo.me/0'+phone.slice(3),['Открыть Zalo','Open Zalo','Mở Zalo']]);
     }
     options.push(
      ['sms:'+phone,['Написать SMS','Send SMS','Gửi SMS']],
      ['tel:'+phone,['Позвонить','Call','Gọi điện']],
     );
     for(const [href,labels] of options){
      const link=document.createElement('a');
      link.className='umma-chat-order-action';
      link.href=href;
      if(href.startsWith('https://')){
       link.target='_blank';
       link.rel='noopener noreferrer';
      }
      link.textContent=localize(labels,locale);
      actions.append(link);
     }
     button.hidden=true;
     actions.querySelector('a')?.focus();
    }else contactFallback(actions,view,locale,localize(['Номер курьера пока недоступен.','The courier’s number is currently unavailable.','Hiện chưa có số của tài xế.'],locale),Boolean(number));
   }catch{
    if(root.isConnected)contactFallback(actions,view,locale,localize(['Не удалось получить контакты. Попробуйте ещё раз.','Could not load contact details. Try again.','Không lấy được số liên hệ. Vui lòng thử lại.'],locale),Boolean(number));
   }finally{button.disabled=false;}
  };
  return root;
 }
 function trackingLink(view){
  return carrierLink(view?.trackingUrl);
 }
 function trackLabel(locale){
  return localize(['Отследить Grab Express','Track Grab Express','Theo dõi Grab Express'],locale);
 }
 function staffCard(view){
  if(!view)return '';
  const address=trackingLink(view);
  const escape=value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  const id=typeof view.trackingId==='string'&&/^ALG-[A-Z0-9-]+$/i.test(view.trackingId)?' · '+view.trackingId:'';
  const staffAddress=address||allingoLink(view.allingoUrl)||
   allingoLink(view.trackingUrl)||allingoLink('https://business.allingo.vn/track/'+view.trackingId);
  const link=staffAddress?'<a class="kitchen-action" href="'+escape(staffAddress)+'" target="_blank" rel="noopener noreferrer">'+
   (address?trackLabel('ru'):'Открыть Allingo')+'</a>':'';
  const copy=address?'<button type="button" class="kitchen-action" data-grab-copy="'+escape(address)+'">Скопировать ссылку клиенту</button>':'';
  const manage='';
  return '<section class="umma-grab-staff"><p><strong>Grab Express'+id+'</strong> · '+title(view.stage,'ru')+'</p><div class="umma-grab-staff-actions">'+link+copy+manage+'<p role="status" data-grab-copy-status></p></div></section>';
 }
 document.addEventListener('click',async event=>{
  const button=event.target.closest?.('[data-grab-copy]');
  if(!button)return;
  const status=button.parentElement.querySelector('[data-grab-copy-status]');
  try{
   await navigator.clipboard.writeText(button.dataset.grabCopy);
   status.textContent='Ссылка скопирована';
  }catch{
   status.textContent=button.dataset.grabCopy;
  }
 });
 window.ummaGrabTracking={title,trackingLink,trackLabel,carrierLink,staffCard,allingoLink,renderDetails,photoGallery,photoLink,proofPhotos,contactButton};
})();
