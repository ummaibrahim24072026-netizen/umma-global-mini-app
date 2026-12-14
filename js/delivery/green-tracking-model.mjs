// Provider-neutral, customer-facing tracking model. Preparation branch only.
// Input must come from an authenticated order-scoped UMMA server endpoint.
// This is NOT the Green or AllinGo webhook payload schema.
const stages=['awaiting','booked','assigned','arrived','picked_up','delivered'];
const terminal=new Set(['delivered','cancelled','failed']);
const paidActive=new Set(['assigned','arrived','picked_up']);
const labels={
 ru:{awaiting:'Ожидаем курьера',booked:'Курьер вызван',assigned:'Курьер едет в кафе',arrived:'Курьер прибыл в кафе',picked_up:'Курьер едет к вам',delivered:'Заказ доставлен',cancelled:'Доставка отменена',failed:'Возникла проблема с доставкой',pickup:'Фото получения товара курьером',dropoff:'Фото вручения товара',waiting:'Фото пока недоступно',location:'Местоположение курьера',stale:'Последняя известная позиция',noLocation:'Координаты курьера пока недоступны',manual:'Статус подтверждён кафе',provider:'Данные перевозчика',tracking:'Открыть карту Green Express'},
 en:{awaiting:'Awaiting courier',booked:'Courier requested',assigned:'Courier heading to cafe',arrived:'Courier at cafe',picked_up:'Courier on the way to you',delivered:'Delivered',cancelled:'Delivery cancelled',failed:'Delivery problem',pickup:'Pickup proof photo',dropoff:'Delivery proof photo',waiting:'Photo not available yet',location:'Courier location',stale:'Last known position',noLocation:'Courier coordinates not available yet',manual:'Confirmed by cafe',provider:'Carrier data',tracking:'Open Green Express tracking'},
 vi:{awaiting:'Đang chờ tài xế',booked:'Đã gọi tài xế',assigned:'Tài xế đang đến quán',arrived:'Tài xế đã đến quán',picked_up:'Tài xế đang giao hàng',delivered:'Đã giao hàng',cancelled:'Đã hủy giao hàng',failed:'Giao hàng gặp sự cố',pickup:'Ảnh nhận hàng',dropoff:'Ảnh giao hàng',waiting:'Chưa có ảnh',location:'Vị trí tài xế',stale:'Vị trí gần nhất',noLocation:'Chưa có tọa độ tài xế',manual:'Quán đã xác nhận',provider:'Dữ liệu đơn vị vận chuyển',tracking:'Mở bản đồ Green Express'}
};
const point=p=>p&&Number.isFinite(p.latitude)&&Number.isFinite(p.longitude)&&Math.abs(p.latitude)<=90&&Math.abs(p.longitude)<=180?{latitude:p.latitude,longitude:p.longitude}:null;
const timestamp=value=>typeof value==='string'&&value.length<=40?Date.parse(value):NaN;
const proofId=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(v)?v:null;
function greenUrl(raw){
 if(typeof raw!=='string'||raw.length>1000||!/^[\x21-\x7e]+$/.test(raw)||raw.includes('\\'))return null;
 try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&/^(?:[a-z0-9-]+\.)*(?:greensm\.com|xanhsm\.com)$/i.test(u.hostname)&&u.pathname!=='/'?u.href:null;}catch{return null;}
}
export function trackingView(order,snapshot,{locale='ru',now=Date.now(),demo=false}={}){
 if(!order||order.orderType!=='delivery'||order.paymentStatus!=='paid'||order.status==='cancelled'||!order.id||!snapshot||snapshot.orderId!==order.id||snapshot.carrier!=='green_sm')return null;
 if(demo?snapshot.mode!=='sandbox':snapshot.mode!=='live')return null;
 if(!['provider','manual'].includes(snapshot.source)||![...stages,'cancelled','failed'].includes(snapshot.stage))return null;
 const l=labels[String(locale).toLowerCase().startsWith('ru')?'ru':String(locale).toLowerCase().startsWith('vi')?'vi':'en'];
 const stage=snapshot.stage,closed=terminal.has(stage);
 const pickup=point(snapshot.pickup),dropoff=point(snapshot.dropoff);
 let courier=null;
 // Manual stage changes never synthesize a moving courier or ETA.
 if(snapshot.source==='provider'&&paidActive.has(stage)&&!closed){
  const p=point(snapshot.courierLocation),time=timestamp(snapshot.courierLocation?.observedAt);
  if(p&&Number.isFinite(time)&&time<=now+30000&&time>=now-600000)courier={...p,observedAt:snapshot.courierLocation.observedAt,stale:now-time>120000};
 }
 const proofs=['pickup','dropoff'].map(kind=>{
  const e=snapshot.proofs?.find?.(p=>p?.kind===kind&&p.orderId===order.id&&p.mode===snapshot.mode&&['provider','manual'].includes(p.source)&&proofId(p.id)&&Number.isFinite(timestamp(p.capturedAt))&&timestamp(p.capturedAt)<=now+30000);
  // A photo is exposed only when the relevant handover occurred. No photo URL
  // comes directly from the carrier. An authenticated UMMA proof endpoint resolves id.
  const reached=kind==='pickup'?['picked_up','delivered'].includes(stage):stage==='delivered';
  return {kind,label:l[kind],id:reached&&e?e.id:null,capturedAt:reached&&e?e.capturedAt:null,source:reached&&e?e.source:null,emptyLabel:l.waiting};
 });
 return {stage,title:l[stage],sourceLabel:snapshot.source==='provider'?l.provider:l.manual,closed,pickup,dropoff,courier,locationLabel:courier?(courier.stale?l.stale:l.location):l.noLocation,proofs,trackingUrl:!closed&&paidActive.has(stage)?greenUrl(snapshot.trackingUrl):null,trackingLabel:l.tracking,demo};
}
