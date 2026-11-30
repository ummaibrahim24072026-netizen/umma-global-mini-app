/* Order-scoped customer/courier chat. Polling never replaces playing media elements. */
(() => {
 'use strict';
 const endpoint='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/delivery-chat';
 const language=()=>window.ummaMenuI18n?.language||window.ummaI18n?.language||window.Telegram?.WebApp?.initDataUnsafe?.user?.language_code?.split('-')[0]||(window.ummaStaffAuth?'ru':'en');
 const t=s=>window.ummaMenuI18n?.t(s)||window.ummaI18n?.t(s)||s;
 let view=null;
 async function api(v,action,args={}){
  const initData=window.ummaStaffAuth?.credential()||window.Telegram?.WebApp?.initData;
  const credentials=v.requestKey?{receiptKey:v.requestKey,requestKey:args.requestKey||v.requestKey}:{initData};
  if(!v.requestKey&&!initData)throw Error(t('Войдите в приложение снова.'));
  const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,orderId:v.id,language:language(),...args,...credentials}),signal:AbortSignal.timeout(action==='translate'?100000:20000)});
  const data=await r.json();if(!r.ok||!data.ok){const e=Error(t(data.error||'Не удалось открыть чат.'));e.code=data.code;throw e;}return data;
 }
 function el(tag,text,cls){const e=document.createElement(tag);if(text!=null)e.textContent=t(text);if(cls)e.className=cls;return e;}
 const chatWords={
  ru:{archive:'Сохранённые',locked:'Сохранённый чат · только чтение',until:'Можно писать до {time}',empty:'Нет активных чатов',noMessages:'Сообщений пока нет',photo:'Фото',video:'Видео',voice:'Голосовое сообщение',courier:'Курьер',customer:'Клиент',order:'Заказ №',messages:'Сообщения',searchOrders:'Поиск по номеру заказа',noMatches:'Чаты по этому номеру не найдены',loadError:'Не удалось загрузить чаты. Повторяем подключение…'},
  en:{archive:'Saved chats',locked:'Saved chat · read only',until:'You can send messages until {time}',empty:'No active chats',noMessages:'No messages yet',photo:'Photo',video:'Video',voice:'Voice message',courier:'Courier',customer:'Customer',order:'Order #',messages:'Messages',searchOrders:'Search by order number',noMatches:'No matching chats',loadError:'Could not load chats. Reconnecting…'},
  vi:{archive:'Đã lưu',locked:'Cuộc trò chuyện đã lưu · chỉ đọc',until:'Có thể nhắn tin đến {time}',empty:'Không có cuộc trò chuyện đang mở',noMessages:'Chưa có tin nhắn',photo:'Ảnh',video:'Video',voice:'Tin nhắn thoại',courier:'Tài xế',customer:'Khách hàng',order:'Đơn #',messages:'Tin nhắn',searchOrders:'Tìm theo mã đơn',noMatches:'Không tìm thấy cuộc trò chuyện',loadError:'Không tải được cuộc trò chuyện. Đang kết nối lại…'}
 };
 const words=()=>chatWords[language()]||chatWords.en;
 const remaining=state=>Date.parse(state?.closesAt)-Date.parse(state?.checkedAt);
 const localDeadline=state=>Date.now()+remaining(state);
 const timeLabel=(value,withDate=false)=>{
  const date=new Date(value),today=new Date();
  const hm={hour:'2-digit',minute:'2-digit'};
  const md={month:'short',day:'numeric'};
  return new Intl.DateTimeFormat(language(),withDate?{...md,...hm}:
   date.toDateString()===today.toDateString()?hm:md).format(date);
 };
 function previewText(message){
  const w=words();
  return message?.text?.trim()||w[message?.kind]||w.noMessages;
 }
 function chatRow(onOpen){
  const button=el('button',null,'delivery-thread-row');button.type='button';
  const title=el('strong',null,'delivery-thread-title');
  const preview=el('small',null,'delivery-thread-preview');preview.dir='auto';
  const time=el('time'),badge=el('span',null,'messages-unread');
  button.append(title,time,preview,badge);
  button.onclick=()=>onOpen(button);
  return {button,update(order,role){
   const w=words(),message=order.lastMessage;
   title.textContent=w[role]+' · '+w.order+order.orderNumber;
   preview.textContent=previewText(message);
   time.textContent=message?.at?timeLabel(message.at):'';
   time.dateTime=message?.at||'';
   badge.textContent=String(order.unread||'');
   badge.hidden=!order.unread;
  }};
 }
 function archivePanel(container){
  const details=el('details',null,'delivery-saved-chats'),summary=el('summary'),label=el('span'),count=el('small');
  const list=el('div',null,'delivery-thread-list');
  summary.append(label,count);details.append(summary,list);container.append(details);
  return {details,list,update(total,unread){
   label.textContent=words().archive;
   count.textContent=String(unread||total);
   count.classList.toggle('has-unread',Boolean(unread));
   details.hidden=!total;
  }};
 }
 function sortThreads(a,b){
  return (Date.parse(b.lastMessage?.at)||0)-(Date.parse(a.lastMessage?.at)||0)||
   Number(b.orderNumber)-Number(a.orderNumber);
 }
 function status(v,s){if(view===v)v.status.textContent=t(s);}
 function closePhoto(v){v.photoViewer?.close();v.photoViewer?.remove();v.photoViewer=null;}
 function close(){
  const v=view;
  if(!v)return;
  view=null;
  closePhoto(v);
  clearTimeout(v.timer);
  clearTimeout(v.deadlineTimer);
  window.speechSynthesis?.cancel();
  window.visualViewport?.removeEventListener('resize',v.resize);
  v.threadObserver?.disconnect();
  v.composer.close();
  v.composer.clear();
  v.dialog.querySelectorAll('audio,video').forEach(m=>m.pause?.());
  v.dialog.remove();
  const collapsedArchive=v.opener?.closest('.delivery-saved-chats:not([open])');
  if(v.restoreFocus)v.restoreFocus();
  else (collapsedArchive?.querySelector('summary')||v.opener)?.focus();
  window.dispatchEvent(new Event('umma:delivery-chat-close'));
 }
 function busy(v,sending){
  v.sending=sending;
  v.composer.busy(sending||!v.canSend);
  v.send.setAttribute('aria-busy',String(sending));
 }
 function media(tag,url,label,translated=false){const node=el(tag);node.src=url;node.dataset.chatMedia=translated?'translated':'original';node.dataset.urlCreated=String(Date.now());node.setAttribute('aria-label',t(label));if(tag==='img'){node.alt=t(label);node.loading='lazy';}else{node.controls=true;node.preload='metadata';if(tag==='video')node.playsInline=true;}return node;}
 const photoCopy={
  ru:['Курьер забрал заказ','Заказ доставлен','Открыть фото','Закрыть','Фото недоступно'],
  en:['Courier picked up the order','Order delivered','View photo','Close','Photo unavailable'],
  vi:['Tài xế đã lấy đơn','Đơn đã được giao','Xem ảnh','Đóng','Không xem được ảnh'],
  ko:['배달원이 주문을 픽업했습니다','배달 완료','사진 보기','닫기','사진을 볼 수 없습니다'],
  zh:['骑手已取餐','订单已送达','查看照片','关闭','照片暂不可用'],
  de:['Der Kurier hat die Bestellung abgeholt','Bestellung zugestellt','Foto ansehen','Schließen','Foto nicht verfügbar'],
  fr:['Le livreur a récupéré la commande','Commande livrée','Voir la photo','Fermer','Photo indisponible'],
  th:['ไรเดอร์รับออเดอร์แล้ว','จัดส่งแล้ว','ดูรูปภาพ','ปิด','ไม่สามารถแสดงรูปภาพได้'],
  ms:['Penghantar telah mengambil pesanan','Pesanan telah dihantar','Lihat foto','Tutup','Foto tidak tersedia'],
  id:['Kurir telah mengambil pesanan','Pesanan telah diantar','Lihat foto','Tutup','Foto tidak tersedia'],
  ar:['استلم المندوب الطلب','تم تسليم الطلب','عرض الصورة','إغلاق','الصورة غير متاحة'],
  pt:['O estafeta recolheu o pedido','Pedido entregue','Ver foto','Fechar','Foto indisponível']
 };
 function showPhoto(lang,title,closeLabel,unavailable,source,restoreFocus){
  const dialog=el('dialog',undefined,'chat-photo-viewer');
  dialog.setAttribute('aria-label',title);dialog.dir=lang==='ar'?'rtl':'ltr';
  const header=el('header'),heading=el('strong'),dismiss=el('button');
  heading.textContent=title;dismiss.textContent=closeLabel;dismiss.type='button';
  const image=el('img'),error=el('p');image.alt=title;image.referrerPolicy='no-referrer';image.hidden=true;
  error.textContent=unavailable;error.hidden=true;error.setAttribute('role','status');
  const failed=()=>{image.hidden=true;error.hidden=false;dialog.removeAttribute('aria-busy');};
  image.onload=()=>{image.hidden=false;dialog.removeAttribute('aria-busy');};
  image.onerror=failed;
  header.append(heading,dismiss);dialog.append(header,image,error);document.body.append(dialog);
  dismiss.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{dialog.remove();restoreFocus();});
  dialog.setAttribute('aria-busy','true');
  dialog.showModal();dismiss.focus();
  if(typeof source==='string')image.src=source;
  else Promise.resolve().then(source).then(url=>{
   if(!dialog.open)return;
   if(url)image.src=url;
   else failed();
  }).catch(()=>{if(dialog.open)failed();});
  return dialog;
 }
 function openPhoto(v,photo,button,title,closeLabel,unavailable){
  closePhoto(v);
  const dialog=showPhoto(v.language,title,closeLabel,unavailable,photo.mediaUrl,()=>{
   if(v.photoViewer===dialog)v.photoViewer=null;
   if(view===v&&button.isConnected)button.focus();
  });
  v.photoViewer=dialog;
 }
 const receiptPhotos=(receipt,args)=>api({id:receipt.id,requestKey:receipt.requestKey},'receiptPhotos',args);
 window.ummaReceiptPhotos={
  async kinds(receipt){return (await receiptPhotos(receipt)).kinds;},
  label(lang){return (photoCopy[lang]||photoCopy.en)[2];},
  open(receipt,kind,lang,restoreFocus){
   const [pickup,handover,,close,unavailable]=photoCopy[lang]||photoCopy.en;
   return showPhoto(lang,kind==='pickup'?pickup:handover,close,unavailable,
    async()=>(await receiptPhotos(receipt,{kind})).mediaUrl,restoreFocus);
  }
 };
 function renderPhoto(v,photo){
  const [pickup,handover,viewLabel,closeLabel,unavailable]=photoCopy[v.language]||photoCopy.en;
  const title=photo.kind==='pickup'?pickup:handover;
  let row=v.photoRows.get(photo.id);
  if(!row){
   row=el('li',null,'chat-delivery-photo');
   row.dataset.deliveryPhotoKind=photo.kind;
   row.heading=el('strong');row.time=el('time');
   const header=el('div',undefined,'chat-delivery-photo-header');header.append(row.heading,row.time);
   row.button=el('button');row.button.type='button';
   row.image=el('img');row.image.loading='lazy';row.image.referrerPolicy='no-referrer';
   row.caption=el('span');row.button.append(row.image,row.caption);
   row.error=el('small');row.error.hidden=true;
   row.image.onerror=()=>{row.imageFailed=true;row.button.hidden=true;row.error.hidden=false;};
   row.append(header,row.button,row.error);v.photoRows.set(photo.id,row);
  }
  row.dir=v.language==='ar'?'rtl':'ltr';
  row.heading.textContent=title;row.caption.textContent=viewLabel;row.error.textContent=unavailable;row.image.alt='';
  row.time.dateTime=photo.createdAt;
  row.time.textContent=new Intl.DateTimeFormat(v.language,{hour:'2-digit',minute:'2-digit'}).format(new Date(photo.createdAt));
  row.button.setAttribute('aria-label',viewLabel+' · '+title);
  if(photo.mediaUrl&&(!row.image.hasAttribute('src')||row.imageFailed&&row.image.getAttribute('src')!==photo.mediaUrl)){
   row.imageFailed=false;row.image.src=photo.mediaUrl;
  }
  row.button.hidden=!photo.mediaUrl||!!row.imageFailed;row.error.hidden=!row.button.hidden;
  row.button.onclick=()=>openPhoto(v,photo,row.button,title,closeLabel,unavailable);
  return row;
 }
 function followLatest(v){
  if(view!==v||!v.followBottom)return;
  v.list.scrollTop=v.list.scrollHeight;
  v.followedTop=v.list.scrollTop;
 }
 function resetThread(v){
  v.followBottom=true;
  v.threadObserver?.disconnect();
  v.threadObserver?.observe(v.list);
  closePhoto(v);v.messages.clear();v.rows.clear();v.photos.clear();v.photoRows.clear();
  v.list.querySelectorAll('audio,video').forEach(m=>m.pause?.());v.list.replaceChildren();v.historyComplete=false;
 }
 function renderMessage(v,m){
  let row=v.rows.get(m.id);
  if(!row){
   row=el('li',null,'chat-message connect-chat-bubble');
   row.dataset.message=m.id;
   row.dataset.direction=m.own?'customer':'staff';
   row.setAttribute('translate','no');
   if(!m.own){
    const author=el('strong',v.context.role==='customer'?'Курьер':'Клиент','connect-text-author');
    author.setAttribute('translate','yes');
    row.append(author);
   }
   const content=el('div',null,'chat-message-content');
   row.append(content);row.content=content;row.mediaContent=el('div');row.bodyContent=el('div');content.append(row.mediaContent,row.bodyContent);
   const meta=el('div',null,'connect-message-meta');
   const time=el('small');
   time.textContent=new Date(m.createdAt).toLocaleTimeString(v.language,{hour:'2-digit',minute:'2-digit'});
   meta.append(time);
   if(m.own){
    row.read=el('small',null,'connect-receipt');
    meta.append(row.read);
   }
   row.append(meta);
   v.rows.set(m.id,row);
  }
  const tr=m.translation,signature=JSON.stringify([m.text,m.kind,!!m.mediaUrl,tr?.state,tr?.text,!!tr?.audioUrl,v.language]);
  if(row.signature!==signature){row.signature=signature;row.bodyContent.replaceChildren();
   if(m.mediaUrl&&m.kind!=='text'&&!row.mediaContent.children.length){
    if(m.kind==='voice'){const label=el('small','Оригинал');label.setAttribute('translate','yes');row.mediaContent.append(label);}
    row.mediaContent.append(media(m.kind==='photo'?'img':m.kind==='video'?'video':'audio',m.mediaUrl,m.kind==='photo'?'Фотография':m.kind==='video'?'Видео':'Голосовое сообщение'));
   }
   const translated=!m.own&&tr?.state==='ready';
   if(m.text||translated){const text=el('p');text.textContent=translated?tr.text:m.text;text.dir='auto';row.bodyContent.append(text);}
   if(translated){const label=el('small','Автоперевод');label.setAttribute('translate','yes');row.bodyContent.append(label);const original=el('details'),summary=el('summary','Показать оригинал');summary.setAttribute('translate','yes');const source=el('p');source.textContent=tr.transcript||m.text;source.dir='auto';original.append(summary,source);row.bodyContent.append(original);
    if(!tr.audioUrl&&window.speechSynthesis&&window.SpeechSynthesisUtterance){const listen=el('button','Прослушать перевод');listen.type='button';listen.dataset.chatSpeak=m.id;listen.onclick=()=>{const voices=window.speechSynthesis.getVoices(),voice=voices.find(voice=>voice.lang.toLowerCase().split(/[-_]/)[0]===v.language);if(!voice){status(v,'На телефоне нет голоса для выбранного языка.');return;}window.speechSynthesis.cancel();const speech=new SpeechSynthesisUtterance(tr.text);speech.lang=voice.lang;speech.voice=voice;speech.onerror=()=>status(v,'Не удалось озвучить перевод.');window.speechSynthesis.speak(speech);};row.bodyContent.append(listen);}
    if(tr.audioUrl){const label=el('small','Озвучка перевода · ИИ');label.setAttribute('translate','yes');row.bodyContent.append(label,media('audio',tr.audioUrl,'Озвучка перевода · ИИ',true));}
   }else if(!m.own&&(m.kind==='voice'||!!m.text)){const label=el('small',m.kind==='voice'&&!v.voiceConfigured?'Голосовая запись доступна в оригинале.':!v.configured?'Автоперевод пока недоступен. Показан оригинал.':tr?.state==='failed'?'Не удалось перевести. Оригинал сохранён.':'Переводим…');label.setAttribute('translate','yes');row.bodyContent.append(label);}
   if(!m.own&&tr?.state==='failed'&&(m.kind!=='voice'||v.voiceConfigured)){
    const retry=el('button','Повторить перевод');retry.type='button';retry.dataset.chatRetry=m.id;
    retry.onclick=async()=>{if(v.translating)return;v.translating=true;retry.disabled=true;status(v,'Переводим…');
     try{await api(v,'translate',{messageId:m.id,retry:true});v.providerFailed=false;v.nextTry.delete(m.id);await poll(v,false);}
     catch(e){status(v,e.message);}
     finally{v.translating=false;retry.disabled=false;}
    };row.bodyContent.append(retry);
   }
  }
  for(const node of row.content.querySelectorAll('[data-chat-media]'))if(Date.now()-Number(node.dataset.urlCreated)>(v.context.role==='courier'?55000:720000)&&node.paused!==false){const url=node.dataset.chatMedia==='translated'?tr?.audioUrl:m.mediaUrl;if(url){node.src=url;node.dataset.urlCreated=String(Date.now());}}
  if(row.read){
   const label=t(m.readAt?'Прочитано':'Отправлено');
   row.read.textContent=m.readAt?'✓✓':'✓';
   row.read.dataset.read=String(!!m.readAt);
   row.read.title=label;
   row.read.setAttribute('aria-label',label);
  }
  return row;
 }
 async function translateNext(v,messages){
  if(v.translating||!v.configured||view!==v||document.hidden)return;
  const m=messages.find(m=>!m.own&&(m.kind!=='voice'||v.voiceConfigured)&&(m.kind==='voice'||!!m.text)&&m.translation?.state!=='ready'&&(m.translation?.attempts||0)<3&&(v.nextTry.get(m.id)||0)<Date.now());if(!m)return;
  v.translating=true;v.nextTry.set(m.id,Date.now()+35000);
  try{await api(v,'translate',{messageId:m.id});if(view===v)void poll(v,false);}
  catch(e){if(view===v&&['TRANSLATION_UNAVAILABLE','TRANSLATION_FAILED'].includes(e.code)){status(v,e.message);}}
  finally{v.translating=false;}
 }
 function updateComposer(v){
  clearTimeout(v.deadlineTimer);
  const context=v.context;
  const left=v.deadline-Date.now();
  const expired=Number.isFinite(left)&&left<=0;
  v.canSend=context.canSend&&!expired;
  const archived=context.archived||expired;
  const w=words();
  v.note.textContent=archived?w.locked:context.waiting?t('Чат станет доступен после назначения курьера.'):
   v.canSend&&context.closesAt?w.until.replace('{time}',timeLabel(context.closesAt,true)):
   v.canSend?'':t('Отправка сообщений в этом чате недоступна.');
  const showComposer=v.canSend&&!context.waiting;
  if(!showComposer&&!v.form.hidden)v.composer.close();
  v.form.hidden=!showComposer;
  if(!v.sending)busy(v,false);
  if(showComposer&&Number.isFinite(left))v.deadlineTimer=setTimeout(()=>{
   if(view!==v)return;
   updateComposer(v);
   window.dispatchEvent(new Event('umma:delivery-chat-update'));
  },left);
 }
 function schedulePoll(v){if(view!==v)return;clearTimeout(v.timer);v.timer=setTimeout(()=>{if(document.hidden)schedulePoll(v);else void poll(v);},5000);}
 async function poll(v,schedule=true,before){
  if(view!==v||v.polling)return;v.polling=true;
  try{const data=await api(v,'list',before?{before}:{});if(view!==v)return;if(v.threadKey&&v.threadKey!==data.context.threadKey){resetThread(v);v.pending=null;}v.threadKey=data.context.threadKey;v.retry.hidden=true;v.context=data.context;v.deadline=localDeadline(data.context);v.configured=data.translationConfigured;v.voiceConfigured=data.translationProvider!=='mymemory'&&data.voiceTranslationConfigured!==false;
   const nextLanguage=language();if(v.language!==nextLanguage){v.language=nextLanguage;v.nextTry.clear();}
   v.title.textContent=t(data.context.role==='customer'?'Чат с курьером':'Чат с клиентом')+' · №'+data.context.orderNumber;
   v.dialog.setAttribute('aria-label',v.title.textContent);
   updateComposer(v);
   v.disclosure.hidden=data.translationProvider!=='mymemory';
   v.translationNote.textContent=t(v.configured?(v.voiceConfigured?'Текст и голос переводятся автоматически. Озвучка перевода создана ИИ.':'Текст переводится автоматически. Для речи используйте микрофон на клавиатуре, затем отправьте текст. Голосовые записи доступны в оригинале.'):'Автоперевод пока недоступен. Сообщения доставляются в оригинале.');
   const anchor=before?v.list.firstElementChild:null;
   const anchorTop=anchor?.getBoundingClientRect().top;
   for(const m of data.messages){v.messages.set(m.id,m);}
   if(Array.isArray(data.deliveryPhotos)){
    v.photos=new Map(data.deliveryPhotos.map(photo=>[photo.id,photo]));
    for(const [id,row] of v.photoRows)if(!v.photos.has(id)){row.remove();v.photoRows.delete(id);}
   }
   const sorted=[...v.messages.values()].sort((a,b)=>a.seq-b.seq);
   const timeline=[
    ...sorted.map(message=>({at:Date.parse(message.createdAt),row:renderMessage(v,message)})),
    ...[...v.photos.values()].map(photo=>({at:Date.parse(photo.createdAt),row:renderPhoto(v,photo)}))
   ].sort((a,b)=>a.at-b.at);
   v.threadObserver?.disconnect();
   v.threadObserver?.observe(v.list);
   timeline.forEach(({row},i)=>{
    if(v.list.children[i]!==row)v.list.insertBefore(row,v.list.children[i]||null);
    v.threadObserver?.observe(row);
   });
   if(data.messages.length<50)v.historyComplete=true;v.older.hidden=!!v.historyComplete;v.older.disabled=false;
   if(anchor)v.list.scrollTop+=anchor.getBoundingClientRect().top-anchorTop;
   if(!v.sending)status(v,'');
   followLatest(v);
   if(data.context.role==='customer'&&v.requestKey&&!before&&!document.hidden){
    window.dispatchEvent(new CustomEvent('umma:courier-chat-read',{detail:{orderId:v.id}}));
   }
   void translateNext(v,sorted);
   if(!before){
    const latest=sorted.at(-1);
    const lastMessage=latest?{kind:latest.kind,text:latest.text,at:latest.createdAt}:null;
    window.dispatchEvent(new CustomEvent('umma:delivery-chat-update',{detail:{orderId:v.id,context:v.context,lastMessage}}));
   }
  }catch(e){status(v,e.message);v.note.textContent=e.message;v.retry.hidden=['CHAT_ACCESS','CHAT_SELF','CHAT_CLOSED'].includes(e.code);if(['CHAT_ACCESS','CHAT_SELF'].includes(e.code)){
    if(v.context?.role==='courier'){close();return;}
    v.canSend=false;v.form.hidden=true;v.composer.close();v.composer.clear();busy(v,false);resetThread(v);
   }}
  finally{v.polling=false;if(view===v&&schedule)schedulePoll(v);}
 }
 async function send(v){
  if(view!==v||v.sending||!v.canSend||v.form.hidden||v.composer.recording)return;
  if(Number.isFinite(v.deadline)&&Date.now()>=v.deadline){updateComposer(v);return;}
  const text=v.input.value.trim(),draft=v.composer.draft;
  if(!draft&&!text)return;
  if(!v.pending)v.pending={requestKey:crypto.randomUUID(),text,file:draft?.file,kind:draft?.kind||'text',language:language()};
  const p=v.pending;busy(v,true);status(v,'Отправляем…');
  try{
   if(p.file){const mime=p.file.type.split(';')[0];const prepared=await api(v,'prepare',{requestKey:p.requestKey,text:p.text,kind:p.kind,mime,size:p.file.size,language:p.language});
    if(!prepared.sent){
     let finished=false;try{await api(v,'finish',{messageId:prepared.messageId});finished=true;}catch(e){if(e.code!=='CHAT_UPLOAD')throw e;}
     if(!finished){const upload=await fetch(prepared.uploadUrl,{method:'PUT',headers:{'Content-Type':mime,'x-upsert':'false'},body:p.file,signal:AbortSignal.timeout(90000)});
      if(!upload.ok){try{await api(v,'finish',{messageId:prepared.messageId});finished=true;}catch{throw Error(t('Не удалось загрузить файл. Повторите отправку.'));}}
      if(!finished)await api(v,'finish',{messageId:prepared.messageId});
     }
    }
   }else await api(v,'send',{requestKey:p.requestKey,text:p.text,kind:'text',language:p.language});
   if(view!==v)return;v.input.value='';v.composer.clear();v.followBottom=true;status(v,'Отправлено');followLatest(v);await poll(v,false);
  }catch(e){
   status(v,e.message);
   if(view===v&&e.code==='CHAT_CLOSED'){
    v.context.canSend=false;updateComposer(v);void poll(v,false);
   }
  }
  finally{if(view===v)busy(v,false);}
 }
 function open(id,opener,requestKey,restoreFocus){
  close();
  const dialog=el('dialog',null,'umma-connect umma-connect-chat delivery-chat-dialog');
  dialog.setAttribute('aria-label',t('Чат доставки'));
  dialog.dir=language()==='ar'?'rtl':'ltr';
  dialog.dataset.chatTheme='light';
  try{
   const theme=localStorage.getItem('umma:customer:chat:theme:v1');
   if(['light','turquoise','dark','beige','blue','lavender'].includes(theme))dialog.dataset.chatTheme=theme;
  }catch{}
  dialog.innerHTML=`
   <div class="connect-hero">
    <button type="button" class="connect-close" data-chat-close>
     <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7"/></svg>
    </button>
    <span class="connect-hero-icon" aria-hidden="true"><img src="logo/assets/umma-icon-192.png" alt="" width="42" height="42"></span>
    <div class="connect-hero-copy"><h2 tabindex="-1" autofocus></h2></div>
    <details class="connect-chat-menu">
     <summary class="connect-chat-menu-toggle"></summary>
     <div class="connect-chat-menu-panel">
      <p class="chat-translation-note"></p>
      <div class="chat-privacy" hidden>
       <p></p><a href="https://mymemory.translated.net/terms-and-conditions" target="_blank" rel="noopener noreferrer"></a>
      </div>
     </div>
    </details>
   </div>
   <div class="connect-chat-content">
    <p class="chat-note" role="status"></p>
    <button type="button" data-chat-refresh hidden></button>
    <button type="button" class="chat-older" hidden></button>
    <div class="connect-chat-wallpaper"><ol class="chat-messages connect-thread" role="log" aria-live="polite"></ol></div>
    <p class="chat-status" role="status"></p>
    <form class="chat-compose connect-compose" hidden>
     <textarea maxlength="2000" rows="1" dir="auto"></textarea>
     <button type="submit" class="primary connect-send">➤</button>
    </form>
   </div>`;
  const q=s=>dialog.querySelector(s);
  const back=q('[data-chat-close]'),menu=q('.connect-chat-menu-toggle');
  back.setAttribute('aria-label',t('Назад'));menu.setAttribute('aria-label',t('О переводе'));
  const v={
   id,opener,requestKey,restoreFocus,dialog,title:q('h2'),retry:q('[data-chat-refresh]'),note:q('.chat-note'),
   translationNote:q('.chat-translation-note'),disclosure:q('.chat-privacy'),status:q('.chat-status'),
   list:q('.chat-messages'),older:q('.chat-older'),form:q('form'),input:q('textarea'),send:q('[type="submit"]'),
   rows:new Map(),messages:new Map(),photos:new Map(),photoRows:new Map(),nextTry:new Map(),
   language:language(),canSend:false,sending:false,followBottom:true,followedTop:0
  };
  v.title.textContent=t('Чат доставки');
  v.note.textContent=t('Загружаем чат…');
  v.retry.textContent=t('Повторить подключение');
  v.older.textContent=t('Ранее');
  v.list.setAttribute('aria-label',t('Сообщения'));
  v.input.placeholder=t('Сообщение');
  v.input.setAttribute('aria-label',t('Сообщение'));
  v.send.setAttribute('aria-label',t('Отправить'));
  q('.chat-privacy p').textContent=t('MyMemory получает текст сообщения и может хранить его по своим условиям.');
  q('.chat-privacy a').textContent=t('Условия MyMemory');
  v.composer=window.ummaConnectComposer({
   lang:v.language,el,form:v.form,body:v.input,send:v.send,status:v.status,
   compact:true,albums:true,multiple:false,onChange:()=>{v.pending=null;}
  });
  view=v;
  v.retry.onclick=()=>{v.retry.disabled=true;void poll(v,false).finally(()=>{v.retry.disabled=false;});};
  back.onclick=close;
  dialog.addEventListener('cancel',e=>{e.preventDefault();close();});
  dialog.addEventListener('close',()=>{if(view===v)close();});
  v.form.onsubmit=e=>{e.preventDefault();void send(v);};
  v.input.addEventListener('input',()=>{v.pending=null;});
  v.older.onclick=()=>{
   const oldest=Math.min(...[...v.messages.values()].map(m=>m.seq));
   v.followBottom=false;
   v.older.disabled=true;
   void poll(v,false,oldest);
  };
  if(typeof ResizeObserver==='function')v.threadObserver=new ResizeObserver(()=>followLatest(v));
  v.list.addEventListener('scroll',()=>{
   const gap=v.list.scrollHeight-v.list.scrollTop-v.list.clientHeight;
   if(gap<=2)v.followBottom=true;
   else if(v.list.scrollTop<v.followedTop-2)v.followBottom=false;
   v.followedTop=v.list.scrollTop;
  },{passive:true});
  v.resize=()=>{
   if(!window.visualViewport||window.visualViewport.scale!==1)return;
   dialog.style.setProperty('--delivery-chat-viewport',Math.round(window.visualViewport.height)+'px');
   followLatest(v);
  };
  window.visualViewport?.addEventListener('resize',v.resize);
  document.body.append(dialog);
  busy(v,false);
  dialog.showModal();
  v.resize();
  v.title.focus({preventScroll:true});
  void poll(v);
 }
 async function courierThreads(){
  const data=await api({},'courierInbox');
  return data.threads.map(order=>({...order,deadline:localDeadline(order)})).sort(sortThreads);
 }
 function openCourierInbox(opener){
  const dialog=el('dialog',null,'delivery-inbox-dialog');
  dialog.dir=language()==='ar'?'rtl':'ltr';
  dialog.setAttribute('aria-label',words().messages);
  const header=el('header',null,'delivery-inbox-header');
  const toolbar=el('div',null,'delivery-inbox-toolbar');
  const back=el('button',null,'delivery-inbox-back'),title=el('h2');
  back.type='button';back.setAttribute('aria-label',t('Назад'));
  back.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5m7 7-7-7 7-7"/></svg>';
  title.textContent=words().messages;title.tabIndex=-1;title.autofocus=true;
  toolbar.append(back,title);
  const search=el('input');search.type='search';search.inputMode='numeric';
  search.placeholder=words().searchOrders;search.setAttribute('aria-label',words().searchOrders);
  const searchBar=el('div',null,'delivery-inbox-search');searchBar.append(search);
  header.append(toolbar,searchBar);
  const content=el('div',null,'delivery-inbox-content'),active=el('div',null,'delivery-thread-list');
  const feedback=el('p',null,'delivery-inbox-feedback');feedback.setAttribute('role','status');
  const archive=archivePanel(content),rows=new Map();
  content.append(active,feedback);
  let threads=[],loading=false,loaded=false,failed=false;
  let previousQuery='',archiveWasOpen=false;
  function render(){
   const query=search.value.trim().replace(/^(?:№|#)\s*/, '');
   let saved=0,unread=0,openCount=0;
   const queryChanged=query!==previousQuery;
   const archiveWasHidden=archive.details.hidden;
   if(queryChanged){
    if(!previousQuery)archiveWasOpen=archive.details.open;
    else if(!query)archive.details.open=archiveWasOpen;
    previousQuery=query;
   }
   for(const order of threads){
    let row=rows.get(order.id);
    if(query&&!String(order.orderNumber).includes(query)){
     row?.button.remove();
     continue;
    }
    if(!row){row=chatRow(button=>open(order.id,button));rows.set(order.id,row);}
    row.update(order,'customer');
    const archived=order.archived||Date.now()>=order.deadline;
    const parent=archived?archive.list:active;
    const index=archived?saved++:openCount++;
    if(parent.children[index]!==row.button)parent.insertBefore(row.button,parent.children[index]||null);
    if(archived)unread+=order.unread;
   }
   archive.update(saved,unread);
   if(query&&saved&&(queryChanged||archiveWasHidden))archive.details.open=true;
   feedback.textContent=failed?words().loadError:!loaded?t('Загружаем чат…'):
    query?(openCount||saved?'':words().noMatches):openCount?'':words().empty;
   feedback.hidden=!feedback.textContent;
  }
  search.addEventListener('input',render);
  async function refresh(){
   if(loading||document.hidden||view||!dialog.open)return;
   loading=true;
   try{
    const session=window.ummaStaffAuth?.credential();
    const next=await courierThreads();if(!dialog.open)return;
    if(session!==window.ummaStaffAuth?.credential()){dialog.close();return;}
    threads=next;
    window.dispatchEvent(new CustomEvent('umma:courier-inbox-refresh',{detail:{threads}}));
    const ids=new Set(threads.map(order=>order.id));
    for(const [id,row] of rows)if(!ids.has(id)){row.button.remove();rows.delete(id);}
    loaded=true;failed=false;
   }catch{failed=true;}
   finally{loading=false;if(dialog.open)render();}
  }
  const timer=setInterval(()=>{render();void refresh();},5000);
  back.onclick=()=>dialog.close();
  dialog.addEventListener('close',()=>{
   clearInterval(timer);window.removeEventListener('umma:delivery-chat-close',refresh);
   dialog.remove();opener.focus();
  },{once:true});
  dialog.append(header,content);document.body.append(dialog);dialog.showModal();title.focus({preventScroll:true});
  window.addEventListener('umma:delivery-chat-close',refresh);
  render();void refresh();
 }
 document.addEventListener('click',e=>{
  const b=e.target.closest?.('[data-delivery-chat],[data-courier-chat-inbox]');
  if(b?.hasAttribute('data-courier-chat-inbox'))openCourierInbox(b);
  else if(b)open(b.dataset.deliveryChat,b);
 });
 window.addEventListener('umma:languagechange',()=>{if(view){view.language='';resetThread(view);void poll(view,false);}});
 document.addEventListener('visibilitychange',()=>{if(document.hidden)view?.composer.close();else if(view)void poll(view,false);});
 window.addEventListener('pagehide',()=>view?.composer.close());
 window.ummaDeliveryChat={open,dismiss:close,
  isOrderOpen:id=>view?.id===id,
  async unread(order){return (await api({id:order.id,requestKey:order.requestKey},'receiptUnread')).unread;},
  close(){if(view?.photoViewer)closePhoto(view);else close();},isOpen:()=>!!view,
  preview:order=>api({id:order.id,requestKey:order.requestKey},'preview'),
  chatRow,archivePanel,sortThreads,localDeadline,previewText,timeLabel,courierThreads,
  contact:orderId=>api({id:orderId},'contact')};
})();
