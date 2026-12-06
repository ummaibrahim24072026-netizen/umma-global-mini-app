import {createClient} from 'https://esm.sh/@supabase/supabase-js@2.95.3';
import {assortmentClient} from '../_shared/cafe-assortment-auth.ts';
import {assortmentPushText} from './assortment-copy.ts';
import webpush from 'npm:web-push@3.6.7';
const headers={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Allow-Headers':'content-type,x-umma-push-key','Content-Type':'application/json','Cache-Control':'no-store'};
const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
// Exact provider hosts prevent an attacker from using our sender to access arbitrary URLs.
function subscriptionValid(s:any){try{const u=new URL(s.endpoint);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','wns2-par02p.wns.windows.com'].includes(u.hostname)&&u.search.length<4096&&/^[A-Za-z0-9_-]{87}$/.test(s.keys?.p256dh||'')&&/^[A-Za-z0-9_-]{22}$/.test(s.keys?.auth||'');}catch{return false;}}
const words:any={ru:{batch_ready_unpaid:'Блюда приготовились — оплатите предзаказ',batch_ready:'Блюда приготовились — собираем ваш предзаказ',pending:'Заказ отправлен',confirmed:'Заказ принят',preparing:'Готовится',ready:'Заказ готов — можно забирать',completed:'Заказ выдан',cancelled:'Заказ отменён',waiting_courier:'Ищем курьера',courier_assigned:'Курьер назначен',picked_up:'Курьер в пути',delivered:'Заказ доставлен',paid:'Оплачено',refunded:'Возврат оплаты'},en:{batch_ready_unpaid:'Dishes are cooked — please pay for your preorder',batch_ready:'Dishes are cooked — assembling your preorder',pending:'Order sent',confirmed:'Order accepted',preparing:'Preparing your order',ready:'Your order is ready',completed:'Order collected',cancelled:'Order cancelled',waiting_courier:'Finding a courier',courier_assigned:'Courier assigned',picked_up:'Courier is on the way',delivered:'Order delivered',paid:'Payment received',refunded:'Payment refunded'},vi:{batch_ready_unpaid:'Món đã nấu xong — vui lòng thanh toán đơn đặt trước',batch_ready:'Món đã nấu xong — đang chuẩn bị đơn đặt trước',pending:'Đã gửi đơn',confirmed:'Đã nhận đơn',preparing:'Đang chuẩn bị',ready:'Đơn hàng đã sẵn sàng',completed:'Đã nhận món',cancelled:'Đã hủy đơn',waiting_courier:'Đang tìm tài xế',courier_assigned:'Đã có tài xế',picked_up:'Tài xế đang giao',delivered:'Đã giao hàng',paid:'Đã thanh toán',refunded:'Đã hoàn tiền'}};
const courierMessage:Record<string,string>={
 ru:'Новое сообщение от курьера',
 en:'New message from the courier',
 vi:'Tin nhắn mới từ tài xế'
};
function notification(job:any){
 const payload=job.payload;
 if(payload.kind==='dish_available'||payload.kind==='special_request'){
  const product=payload.product;
  let image;
  try{
   const url=new URL(product?.image_url);
   if(url.protocol==='https:'&&!url.username&&!url.password&&url.hostname==='ummaibrahim24072026-netizen.github.io')image=url.href;
  }catch{/* use the existing brand icon when the dish has no photo */}
  const title=product?.['name_'+job.language]||product?.name_en||product?.name_ru||'UMMA CAFE';
  return {eventId:job.id,kind:payload.kind,title,image,productId:payload.productId,
   body:assortmentPushText(payload.kind==='dish_available'?'readyMessage':payload.state,job.language)};
 }
 const title='UMMA · №'+payload.orderNumber;
 if(payload.kind==='courier_chat'){
  return {eventId:job.id,kind:'courier_chat',title,body:courierMessage[job.language]||courierMessage.en,orderId:payload.orderId};
 }
 const labels=words[job.language]||words.en;
 const changes=Object.values(payload.changes||{}).filter(v=>v&&labels[String(v)]&&
  !(v==='preparing'&&payload.changes?.preorder==='batch_ready')).map(v=>
  v==='batch_ready'&&payload.status==='pending'&&payload.paymentStatus!=='paid'?'batch_ready_unpaid':v);
 const body=[...new Set(changes.map(v=>labels[String(v)]))].join(' · ')||labels[payload.status]||'Order update';
 return {eventId:job.id,title,body,order:{...payload,eventId:job.id,eventAt:job.createdAt}};
}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers});if(req.method!=='POST')return reply({ok:false},405);
 try{
  const raw=await req.text();if(raw.length>18000)return reply({ok:false},413);const b=JSON.parse(raw);
  if(!['config','subscribe','unsubscribe','dispatch','assortmentSubscribe'].includes(b.action))return reply({ok:false},400);
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false}});
  const rpc=async(name:string,args:any={})=>{const r=await db.rpc(name,args);if(r.error)throw Error('Push service unavailable');return r.data;};
  let config=await rpc('cafe_push_config');
  if(!config){const keys=webpush.generateVAPIDKeys();config=await rpc('cafe_push_config',{p_candidate:{...keys,dispatchKey:crypto.randomUUID()+crypto.randomUUID()}});}
  if(b.action==='config')return reply({ok:true,publicKey:config.publicKey});
  if(b.action==='dispatch'){
   if(req.headers.get('x-umma-push-key')!==config.dispatchKey)return reply({ok:false},403);
   const jobs=await rpc('cafe_push_lease');let sent=0;
   await Promise.all(jobs.map(async(j:any)=>{
    let success=false,gone=false;
    try{if(!subscriptionValid(j.subscription))gone=true;else{
     await webpush.sendNotification(j.subscription,JSON.stringify(notification(j)),{TTL:3600,urgency:'high',timeout:8000,vapidDetails:{subject:'https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/',publicKey:config.publicKey,privateKey:config.privateKey}});success=true;sent++;}}
    catch(e:any){gone=[404,410].includes(e.statusCode);}
    await rpc('cafe_push_finish',{p_id:j.id,p_lease:j.lease,p_success:success,p_gone:gone});
   }));return reply({ok:true,sent});
  }
  if(b.action==='assortmentSubscribe'){
   if(!subscriptionValid(b.subscription))return reply({ok:false},400);
   const client=await assortmentClient(b);
   await rpc('cafe_assortment_push_subscribe',{p_client:client.key,p_subscription:b.subscription,p_language:b.language||'en'});
   return reply({ok:true});
  }
  if(!/^[0-9a-f-]{36}$/i.test(b.orderId||'')||!/^[0-9a-f-]{36}$/i.test(b.requestKey||'')||!subscriptionValid(b.subscription))return reply({ok:false,error:'Invalid subscription'},400);
  await rpc('cafe_push_subscribe',{p_order:b.orderId,p_key:b.requestKey,p_subscription:b.subscription,p_language:b.language||'ru',p_remove:b.action==='unsubscribe'});
  return reply({ok:true});
 }catch{return reply({ok:false,error:'Уведомления пока недоступны. Попробуйте ещё раз.'},400);}
});
