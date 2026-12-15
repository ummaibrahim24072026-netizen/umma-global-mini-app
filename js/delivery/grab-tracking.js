(()=>{
 'use strict';
 const stages={
  booking:['Заказываем курьера','Requesting a courier','Đang đặt tài xế'],
  booked:['Курьер вызван','Courier requested','Đã gọi tài xế'],
  assigned:['Курьер назначен','Courier assigned','Đã có tài xế'],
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
 window.ummaGrabTracking={title,trackingLink,trackLabel,carrierLink,staffCard};
})();
