/* Order-scoped Green handover evidence. Staff-uploaded, not carrier API media. */
(()=>{
'use strict';
const endpoint='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-green-evidence';
const node=(tag,text)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;return el;};
const words={
 ru:['Фотографии доставки','Получение заказа курьером','Вручение заказа клиенту','Фото пока нет','Загружено сотрудником кафе','Закрыть','Загрузить фото','Не удалось загрузить фотографии.','Сохранено','Выберите JPG или PNG до 2 МБ','Фото уже сохранено или этап доставки ещё не подтверждён.'],
 en:['Delivery photos','Courier pickup','Customer handover','No photo yet','Uploaded by cafe staff','Close','Upload photo','Could not load photos.','Saved','Choose a JPG or PNG up to 2 MB','Photo already saved or delivery stage not confirmed.'],
 vi:['Ảnh giao hàng','Tài xế nhận hàng','Giao hàng cho khách','Chưa có ảnh','Nhân viên quán đã tải lên','Đóng','Tải ảnh lên','Không thể tải ảnh.','Đã lưu','Chọn JPG hoặc PNG tối đa 2 MB','Ảnh đã lưu hoặc chưa xác nhận trạng thái giao hàng.']
};
const lang=locale=>words[String(locale).toLowerCase().startsWith('vi')?'vi':String(locale).toLowerCase().startsWith('en')?'en':'ru'];
const safeUrl=raw=>{try{const u=new URL(raw);return u.protocol==='https:'&&u.hostname==='zwzojugspldexyyljwpr.supabase.co'&&!u.username&&!u.password&&u.pathname.startsWith('/storage/v1/object/sign/green-delivery-evidence/')?u.href:null;}catch{return null;}};
async function api(body){
 const r=await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
 const data=await r.json();if(!r.ok||!data.ok)throw Error(data.code||'EVIDENCE_ERROR');return data;
}
function fileData(file){return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=reject;reader.readAsDataURL(file);});}
async function open({orderId,requestKey,staff=false,locale='ru'}){
 if(document.querySelector('[data-green-evidence-dialog]'))return;
 const t=lang(locale),modal=node('dialog');modal.dataset.greenEvidenceDialog='true';modal.className='web-fulfillment-dialog';
 modal.style.cssText='width:min(92vw,480px);max-height:85vh;overflow:auto;border:1px solid #cde9e9;border-radius:16px;padding:16px;background:white;color:#214747;';
 const heading=node('h2',t[0]),body=node('div'),status=node('p'),close=node('button',t[5]);close.type='button';close.className='plain-btn kitchen-action';close.onclick=()=>modal.close();
 status.setAttribute('role','status');modal.append(heading,body,status,close);document.body.append(modal);modal.addEventListener('close',()=>modal.remove(),{once:true});modal.showModal();
 const auth=()=>staff?{initData:window.ummaStaffAuth?.credential?.()}:{requestKey};
 async function refresh(){
  try{
   const data=await api({action:staff?'staffList':'guestList',orderId,...auth()});if(!modal.open)return;body.replaceChildren();
   for(const [i,kind] of ['pickup','dropoff'].entries()){
    const panel=node('section');panel.style.cssText='display:grid;gap:8px;padding:12px 0;border-bottom:1px solid #dbe8e8;';
    panel.append(node('strong',t[i+1]));
    const proof=data.photos?.find(p=>p.kind===kind),url=safeUrl(proof?.url);
    if(url){const img=node('img');img.src=url;img.alt=t[i+1];img.referrerPolicy='no-referrer';img.style.cssText='width:100%;max-height:300px;object-fit:contain;border-radius:8px;';img.onerror=()=>{img.replaceWith(node('p',t[7]));};panel.append(img,node('small',t[4]));}
    else panel.append(node('p',t[3]));
    const allowed=kind==='pickup'?['arrived','picked_up'].includes(data.stage):data.stage==='picked_up';
    if(staff&&!proof&&allowed){
     const input=node('input');input.type='file';input.accept='image/jpeg,image/png';input.hidden=true;
     const upload=node('button',t[6]);upload.type='button';upload.className='kitchen-action';upload.onclick=()=>input.click();
     input.onchange=async()=>{
      const file=input.files?.[0];if(!file)return;
      if(!['image/jpeg','image/png'].includes(file.type)||file.size>2097152||!file.size){status.textContent=t[9];input.value='';return;}
      upload.disabled=true;
      try{await api({action:'staffUpload',orderId,...auth(),kind,mime:file.type,image:await fileData(file)});status.textContent=t[8];await refresh();}
      catch(e){status.textContent=['PHOTO_ALREADY_SAVED','WRONG_STAGE'].includes(e.message)?t[10]:t[7];}
      finally{upload.disabled=false;input.value='';}
     };panel.append(input,upload,node('small',t[9]));
    }
    body.append(panel);
   }
  }catch{status.textContent=t[7];}
 }
 await refresh();
}
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-green-evidence-order]');if(b)void open({orderId:b.dataset.greenEvidenceOrder,staff:true});});
window.ummaGreenEvidence={render(order,locale){
 const root=document.getElementById('receiptGreenEvidence');if(!root)return;
 const show=order?.orderType==='delivery'&&order.paymentStatus==='paid'&&order.status!=='cancelled'&&Boolean(order.greenSmStage||order.isGreenSm)&&Boolean(order.id&&order.requestKey);
 root.hidden=!show;if(!show){root.replaceChildren();return;}
 const t=lang(locale),b=node('button',t[0]);b.type='button';b.className='plain-btn';b.style.width='100%';b.onclick=()=>void open({orderId:order.id,requestKey:order.requestKey,locale});root.replaceChildren(b);
}};
})();