(()=>{
 'use strict';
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
  picked_up:['Курьер в пути','Out for delivery','Đang giao hàng'],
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
    (url.hostname==='grab.com'||url.hostname.endsWith('.grab.com')||url.hostname==='grb.to'||url.hostname==='business.allingo.vn')?url.href:null;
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
    (url.hostname==='cdn.allingo.vn'||url.hostname.endsWith('.grab.com')||url.hostname.endsWith('.grabtaxi.com'))?url.href:null;
  }catch{return null;}
 }
 function renderDetails(data,locale){
  const frame=document.getElementById('grabAllingoMap');
  const panel=document.getElementById('grabTimeline');
  const page=document.querySelector('.tracking');
  if(!frame||!panel||!page)return false;
  page.classList.add('tracking--grab');
  const embed=allingoLink(data?.allingoUrl);
  frame.hidden=!embed;
  frame.title=localize(['Карта доставки Allingo','Allingo delivery map','Bản đồ giao hàng Allingo'],locale);
  if(embed&&frame.getAttribute('src')!==embed)frame.src=embed;
  if(!embed)frame.removeAttribute('src');
  const events=Array.isArray(data?.timeline)?data.timeline:[];
  const list=panel.querySelector('ol');
  const waiting=panel.querySelector('[data-photo-status]');
  panel.hidden=!events.length&&!data?.checkingPhotos;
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
   if(typeof event.at==='string'&&Number.isFinite(Date.parse(event.at))){
    const time=document.createElement('time');
    time.dateTime=event.at;
    time.textContent=timeFormat.format(new Date(event.at));
    row.append(time);
   }
   const photos=(Array.isArray(event.images)?event.images:[]).map(photoLink).filter(Boolean);
   if(photos.length){
    const gallery=document.createElement('div');
    gallery.className='grab-gallery';
    for(const url of photos){
     const link=document.createElement('a');
     link.href=url;link.target='_blank';link.rel='noopener noreferrer';
     const photo=document.createElement('img');
     photo.src=url;photo.alt=name.textContent;
     photo.loading='lazy';photo.referrerPolicy='no-referrer';
     link.append(photo);gallery.append(link);
    }
    row.append(gallery);
   }
   return row;
  }));
  return Boolean(embed);
 }
 function trackingLink(view){
  if(typeof view?.shareKey!=='string'||!/^[a-f0-9]{64}$/.test(view.shareKey))return carrierLink(view?.trackingUrl);
  const url=new URL('delivery-tracking.html',document.baseURI);
  url.hash=new URLSearchParams({grab:view.shareKey}).toString();
  return url.href;
 }
 function trackLabel(locale){
  return localize(['Отследить Grab Express','Track Grab Express','Theo dõi Grab Express'],locale);
 }
 function staffCard(view){
  if(!view)return '';
  const address=trackingLink(view);
  const escape=value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;');
  const id=typeof view.trackingId==='string'&&/^ALG-[A-Z0-9-]+$/i.test(view.trackingId)?' · '+view.trackingId:'';
  const link=address?'<a class="kitchen-action" href="'+escape(address)+'" target="_blank" rel="noopener noreferrer">'+trackLabel('ru')+'</a>':'';
  const copy=address?'<button type="button" class="kitchen-action" data-grab-copy="'+escape(address)+'">Скопировать ссылку клиенту</button>':'';
  const manage=['booked','assigned','arrived','picked_up','review','returning'].includes(view.stage)?
   '<a class="kitchen-action" href="https://business.allingo.vn" target="_blank" rel="noopener noreferrer">Открыть Allingo</a>':'';
  return '<section><p><strong>Grab Express'+id+'</strong> · '+title(view.stage,'ru')+'</p>'+link+copy+manage+'<p role="status" data-grab-copy-status></p></section>';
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
 window.ummaGrabTracking={title,trackingLink,trackLabel,carrierLink,staffCard,allingoLink,renderDetails};
})();
