/* Device-bound customer channel. The opaque credential never appears in URLs or push payloads. */
(()=>{'use strict';
const API='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-connect',KEY='umma:connect:token:v1';
let token='',joining=null,state=null,dialog=null,busy=false,pending=null,reading=false,refreshing=null,hiddenMessages=new Set();
try{token=localStorage.getItem(KEY)||'';}catch{}
const copy={ru:['Связь с UMMA','Закрыть','Сообщения кафе, акции и обратная связь','Начать переписку','Имя (необязательно)','Получать рассылку об акциях и новых блюдах','Сохранить настройки','Включить уведомления','Отключить уведомления кафе','Напишите нам','Отправить','Переписка сохранится на этом устройстве. Сообщения по заказам — в «Мои сообщения».','Пока сообщений нет.','Сохранено','Уведомления включены','Разрешите уведомления в настройках сайта. На iPhone откройте установленное приложение с экрана «Домой».','Не удалось соединиться. Повторите попытку.','Подключаем…','Вы','UMMA','Уведомления кафе отключены. Уведомления заказов настраиваются отдельно.','Не удалось сохранить доступ на этом устройстве. Разрешите хранение данных сайта.'],en:['Contact UMMA','Close','Cafe updates, offers and feedback','Start conversation','Name (optional)','Subscribe to offers and new dishes','Save preferences','Enable notifications','Disable cafe notifications','Write to us','Send','This conversation stays on this device. Order updates are in “Order updates”.','No messages yet.','Saved','Notifications enabled','Allow notifications in site settings. On iPhone, open the installed app from the Home Screen.','Could not connect. Please retry.','Connecting…','You','UMMA','Cafe notifications disabled. Order alerts have separate settings.','Could not save access on this device. Allow site storage.'],vi:['Liên hệ UMMA','Đóng','Tin tức, ưu đãi và phản hồi','Bắt đầu trò chuyện','Tên (không bắt buộc)','Đăng ký nhận ưu đãi và món mới','Lưu tùy chọn','Bật thông báo','Tắt thông báo quán','Nhắn cho chúng tôi','Gửi','Cuộc trò chuyện lưu trên thiết bị này. Thông báo đơn hàng ở mục “Thông báo”.','Chưa có tin nhắn.','Đã lưu','Đã bật thông báo','Cho phép thông báo trong cài đặt trang. Trên iPhone, mở ứng dụng từ Màn hình chính.','Không thể kết nối. Hãy thử lại.','Đang kết nối…','Bạn','UMMA','Đã tắt thông báo quán. Thông báo đơn hàng có cài đặt riêng.','Không lưu được quyền truy cập. Cho phép lưu dữ liệu trang.']};
const notificationCopy={
 ru:['Включить уведомления о сообщениях и звонках','Сообщение отправлено. Включите уведомления, чтобы увидеть ответ, даже когда UMMA закрыта.','Ответы появятся в чате. Телефон управляет звуком, вибрацией и значком на ярлыке.'],
 en:['Enable message and call notifications','Message sent. Enable notifications to get replies even when UMMA is closed.','Replies appear in this chat. Your phone controls sound, vibration and the app icon badge.'],
 vi:['Bật thông báo tin nhắn và cuộc gọi','Đã gửi tin nhắn. Bật thông báo để nhận phản hồi ngay cả khi đã đóng UMMA.','Phản hồi xuất hiện trong cuộc trò chuyện. Âm thanh, rung và huy hiệu theo cài đặt điện thoại.']
};
const setupCopy={
 ru:['Узнавайте о скидках и новых блюдах UMMA Cafe, даже когда приложение закрыто.','Позже'],
 en:['Get UMMA Cafe offers and new dish alerts even when the app is closed.','Later'],
 vi:['Nhận tin ưu đãi và món mới của UMMA Cafe ngay cả khi đã đóng ứng dụng.','Để sau']
};
const receiptCopy={
 ru:['Отправлено','Прочитано сотрудником'],
 en:['Sent','Read by staff'],
 vi:['Đã gửi','Nhân viên đã đọc']
};
const lang=()=>document.documentElement.lang.split('-')[0],t=i=>(copy[lang()]||copy.en)[i];
const notice=i=>(notificationCopy[lang()]||notificationCopy.en)[i];
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text)e.textContent=text;if(cls)e.className=cls;return e;};
const publicChat=document.body.classList.contains('public-cafe-menu');
const profileAvatar=publicChat?document.getElementById('topbarAvatar'):null;
const brandAvatar='logo/assets/umma-icon-192.png';
const profilePhoto=()=>profileAvatar&&!profileAvatar.hidden?profileAvatar.getAttribute('src'):null;
const calls=publicChat?window.ummaConnectCalls?.({identity:()=>token&&!joining?{token}:null,language:lang,prepare:connect}):null;
const CHAT_THEME_KEY='umma:customer:chat:theme:v1';
const chatThemes=[
 ['light','Светлый','Light','Sáng'],
 ['turquoise','Бирюзовый','Turquoise','Xanh ngọc'],
 ['dark','Тёмно-бирюзовый','Dark teal','Xanh ngọc đậm'],
 ['beige','Бежевый','Beige','Màu be'],
 ['blue','Синий (ночной)','Night blue','Xanh đêm'],
 ['lavender','Лавандовый','Lavender','Oải hương']
];
function savedChatTheme(){
 try{
  const id=localStorage.getItem(CHAT_THEME_KEY);
  return chatThemes.some(([theme])=>theme===id)?id:'light';
 }catch{return 'light';}
}
const CHAT_OPEN_KEY='umma:chat:open';
const reconnectCopy={
 ru:'Нет связи с чатом. Переподключаемся…',
 en:'Chat connection interrupted. Reconnecting…',
 vi:'Mất kết nối với cuộc trò chuyện. Đang kết nối lại…'
};
const translateCopy={
 ru:['Перевести','Переводим…','Перевод временно недоступен. Показан оригинал. Попробуйте ещё раз.'],
 en:['Translate','Translating…','Translation is temporarily unavailable. The original is shown. Please try again.'],
 vi:['Dịch','Đang dịch…','Tạm thời không thể dịch. Đang hiển thị bản gốc. Vui lòng thử lại.']
};
const chatTitles={ru:'Чат UMMA',en:'UMMA Chat',vi:'Trò chuyện UMMA'};
const connectHost=document.getElementById('customerConnectHost');
const inMessages=publicChat&&!!connectHost;
const chatTitle=()=>publicChat?(chatTitles[lang()]||chatTitles.en):t(0);
const customerProfile=document.getElementById('customerProfile');
const profileSettings=document.getElementById('customerChatSettings');
const settingsCopy={
 ru:['Акции и новые блюда','Новости и предложения кафе','Push-уведомления кафе','Сообщения, заказы и звонки, даже вне приложения. Для ответа на звонок откройте его.'],
 en:['Offers and new dishes','Cafe news and offers','Cafe push notifications','Messages, orders and call alerts, even when closed. Open the app to answer calls.'],
 vi:['Ưu đãi và món mới','Tin tức và ưu đãi từ quán','Thông báo đẩy của quán','Tin nhắn, đơn hàng và cuộc gọi, kể cả khi đóng ứng dụng. Mở ứng dụng để trả lời.']
};
const hubTitle=()=>({ru:'Чат с UMMA',en:'Chat with UMMA',vi:'Chat với UMMA'})[lang()]||'Chat with UMMA';
const button=el('button',inMessages?hubTitle():chatTitle(),'umma-connect-button');
const buttonLabel=document.createTextNode(inMessages?hubTitle():chatTitle());
button.replaceChildren(buttonLabel);button.type='button';button.setAttribute('aria-haspopup','dialog');
(connectHost||document.querySelector('.menu-tools')||document.getElementById('cafeNotificationBar')||document.querySelector('header')||document.body).append(button);
async function api(action,data={}){const r=await fetch(API,{method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',signal:AbortSignal.timeout(action==='voice'?115000:15000),body:JSON.stringify({action,token,...data})});const d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||t(16));return d;}
function unread(){return (state?.messages||[]).filter(m=>m.direction!=='customer'&&!m.read_at);}
function badge(){
 const count=unread().length;
 buttonLabel.data=(inMessages?hubTitle():chatTitle())+(count&&!inMessages?' · '+count:'');
 if(inMessages){
  button.dataset.unread=String(count);
  window.dispatchEvent(new Event('umma:messages-count'));
 }
 if(state)navigator.serviceWorker?.controller?.postMessage({type:'UMMA_CONNECT_BADGE',count});
}
function refresh(){
 if(refreshing)return refreshing;
 if(!token||document.hidden||busy)return;
 if(navigator.onLine===false){showReconnect();return;}
 if(publicChat)void window.ummaMenuSyncChatAvatar?.();
 refreshing=(async()=>{
  try{
   const [next]=await Promise.all([api('list'),refreshHidden()]);
   if(busy||document.hidden)return;
   state=next;
   renderSetup();
   syncPushButton();
   if(customerProfile?.open)dialog?.updateProfileSettings?.();
   if(dialog?.open){renderThread();await markRead();}
   else badge();
   if(navigator.onLine!==false)connectionStatus.textContent='';
  }catch{showReconnect();}
  finally{refreshing=null;}
 })();
 return refreshing;
}
const status=el('p');status.setAttribute('role','status');status.setAttribute('aria-live','polite');
const connectionStatus=el('p');connectionStatus.setAttribute('role','status');
function showReconnect(){
 if(dialog?.open&&token)connectionStatus.textContent=reconnectCopy[lang()]||reconnectCopy.en;
}
let list,promotions,push;
let hasBrowserPush;
function syncPushButton(){
 if(!publicChat||!push)return;
 const granted=pushSupported()&&Notification.permission==='granted';
 push.hidden=!pushSupported()||dismissed||Boolean(state?.client?.pushEnabled&&granted&&hasBrowserPush!==false);
}
async function inspectBrowserPush(){
 if(!publicChat||!pushSupported()||Notification.permission!=='granted')return;
 try{
  const registration=await navigator.serviceWorker.getRegistration?.();
  hasBrowserPush=Boolean(await registration?.pushManager.getSubscription());
 }catch{}
 syncPushButton();
 renderSetup();
}
const mediaCopy={
 ru:{album:'Открыть фото и видео',photo:'Открыть фото',video:'Открыть видео',voice:'Прослушать голосовое',error:'Не удалось открыть вложение. Попробуйте ещё раз.'},
 en:{album:'Open photos and videos',photo:'Open photo',video:'Open video',voice:'Listen to voice message',error:'Could not open attachment. Try again.'},
 vi:{album:'Mở ảnh và video',photo:'Mở ảnh',video:'Mở video',voice:'Nghe tin nhắn thoại',error:'Không mở được tệp. Hãy thử lại.'}
};
const TRANSLATE_API='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-connect-translate';
async function translateChat(messageId,language){
 const payload={token,messageId,language};
 const response=await fetch(TRANSLATE_API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(45000)});
 const result=await response.json();
 if(!response.ok||!result.ok||typeof result.text!=='string'||!result.text.trim())throw Error('Translation unavailable');
 return result;
}
const ACTIONS='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-connect-actions';
async function messageAction(action,messageId){
 const response=await fetch(ACTIONS,{method:'POST',headers:{'Content-Type':'application/json'},
  signal:AbortSignal.timeout(action==='hidden'?4000:15000),body:JSON.stringify({token,action,messageId})});
 const result=await response.json();
 if(!response.ok||!result.ok)throw Error(result.code==='READ_OR_NOT_OWN'?'Сообщение уже прочитано. Удалить у всех нельзя.':result.error||'Не удалось выполнить действие.');
 return result;
}
async function refreshHidden(){
 try{const result=await messageAction('hidden');hiddenMessages=new Set(result.ids||[]);}catch{}
}
function downloadAttachment(file){
 const url=URL.createObjectURL(file);
 const link=document.createElement('a');
 link.href=url;link.download=file.name;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(url),30000);
}
async function forwardMessage(m){
 const text=(m.body&&m.body!=='◉ Видеосообщение')?m.body:'';
 if(m.media_kind){
  const result=await api('mediaGet',{messageId:m.id});
  if(m.media_kind==='album'){
   const files=await window.ummaConnectMedia.albumFiles(result.url);
   if(navigator.share&&navigator.canShare?.({files})){
    await navigator.share({files,...(text?{text}:{})});
    return;
   }
   for(const file of files)downloadAttachment(file);
   return;
  }
  const response=await fetch(result.url,{cache:'no-store'});
  if(!response.ok)throw Error('Не удалось загрузить вложение');
  const blob=await response.blob();
  const mime=blob.type||({'photo':'image/jpeg','video':'video/mp4','voice':'audio/webm'}[m.media_kind]);
  const extension=({'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','audio/webm':'webm','audio/mp4':'m4a','audio/ogg':'ogg'})[mime.split(';')[0]]||'bin';
  const file=new File([blob],'UMMA-'+m.media_kind+'-'+m.id.slice(0,8)+'.'+extension,{type:mime});
  if(navigator.share&&navigator.canShare?.({files:[file]})){
   await navigator.share({files:[file],...(text?{text}:{})});
   return;
  }
  // Never forward a filename instead of the actual attachment.
  downloadAttachment(file);
  alert('Файл сохранён. Прикрепите его в WhatsApp или другом чате.');
  return;
 }
 if(navigator.share)await navigator.share({text});
 else if(navigator.clipboard){await navigator.clipboard.writeText(text);alert('Текст скопирован');}
}
function messageMenu(li,m,compact=false){
 const ru=lang()==='ru';
 const labels={ru:['Копировать','Переслать','Удалить у себя','Удалить у всех'],en:['Copy','Forward','Delete for me','Delete for everyone'],vi:['Sao chép','Chuyển tiếp','Xóa phía tôi','Xóa với mọi người']};
 const l=labels[lang()]||labels.en;
 const menu=el('details',null,'connect-message-actions');
 const summary=el('summary','⋯');
 summary.setAttribute('aria-label',ru?'Действия с сообщением':'Message actions');
 menu.append(summary);
 const actions=compact?el('div',null,'connect-message-action-list'):menu;
 if(compact)menu.append(actions);
 const forwardIcon='M14 4l7 7-7 7v-4h-3c-3.5 0-6 1.5-8 4.5.5-6.5 4-10.5 11-10.5z';
 const deleteIcon='M3 6h18M9 6V4h6v2M5 6l1 13a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-13M10 10v7m4-7v7';
 const add=(icon,label,action,danger=false)=>{
  const button=el('button',null,danger?'connect-action-danger':'');
  button.type='button';
  const glyph=el('span',icon.text,'connect-action-icon');
  glyph.setAttribute('aria-hidden','true');
  if(icon.path){
   const ns='http://www.w3.org/2000/svg';
   const svg=document.createElementNS(ns,'svg');
   for(const [name,value] of Object.entries({width:20,height:20,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round',focusable:'false'})){
    svg.setAttribute(name,value);
   }
   const path=document.createElementNS(ns,'path');
   path.setAttribute('d',icon.path);
   svg.append(path);
   glyph.append(svg);
  }
  const title=el('span',label);
  button.append(glyph,title);
  button.onclick=async()=>{
   menu.open=false;
   try{await action();}
   catch(error){if(error?.name!=='AbortError')alert(error?.message||'Не удалось выполнить действие');}
  };
  actions.append(button);
 };
 if(m.body&&m.body!=='◉ Видеосообщение')add({text:'▤'},l[0],async()=>navigator.clipboard.writeText(m.body));
 add({path:forwardIcon},l[1],()=>forwardMessage(m));
 add({path:deleteIcon},l[2],async()=>{await messageAction('hide',m.id);hiddenMessages.add(m.id);renderThread();});
 if(m.direction==='customer'&&!m.read_at)add({path:deleteIcon},l[3],async()=>{
  if(!confirm(l[3]+'?'))return;
  await messageAction('deleteAll',m.id);
  state=await api('list');renderThread();
 },true);
 li.append(menu);
}
function setTextAvatarPhoto(image,photo){
 if(image.getAttribute('src')===photo)return;
 image.hidden=true;
 if(photo)image.src=photo;
 else image.removeAttribute('src');
}
function textAuthor(label,outgoing){
 const header=el('div',null,'connect-text-author');
 const avatar=el('span',null,'connect-text-avatar');
 avatar.setAttribute('aria-hidden','true');
 const image=el('img');
 image.alt='';
 image.hidden=true;
 image.onload=()=>{image.hidden=false;};
 image.onerror=()=>{image.hidden=true;};
 avatar.append(el('span',outgoing?t(18):'U'),image);
 if(!outgoing)setTextAvatarPhoto(image,brandAvatar);
 header.append(avatar,el('strong',label));
 return header;
}
function refreshTextAvatars(){
 if(!list)return;
 const photo=profilePhoto();
 const name=window.ummaMenuProfileName?.()?.trim()||state?.client?.name?.trim()||t(18);
 const initials=Array.from(name).slice(0,2).join('').toLocaleUpperCase();
 for(const avatar of list.querySelectorAll('[data-direction=customer] .connect-text-avatar')){
  avatar.firstElementChild.textContent=initials;
  setTextAvatarPhoto(avatar.querySelector('img'),photo);
 }
}
if(profileAvatar){
 new MutationObserver(()=>{if(dialog?.open)refreshTextAvatars();}).observe(profileAvatar,{
  attributes:true,attributeFilter:['src','hidden']
 });
}
let chatResizeObserver;
let followedScrollTop=0, orderTarget='', targetCard=null;
function syncThreadScroll(){
 if(!dialog?.open)return;
 if(targetCard){
  list.scrollTop+=targetCard.getBoundingClientRect().top-list.getBoundingClientRect().top-12;
 }else if(list.dataset.followBottom==='1')list.scrollTop=list.scrollHeight;
 else return;
 followedScrollTop=list.scrollTop;
}
function followLatestMessage(){
 orderTarget='';
 targetCard=null;
 list.dataset.followBottom='1';
 syncThreadScroll();
}
function syncChatResizeObserver(){
 if(!chatResizeObserver)return;
 chatResizeObserver.disconnect();
 if(!dialog?.open)return;
 // The list can keep its height while a message or order card grows.
 chatResizeObserver.observe(list);
 for(const row of list.children)chatResizeObserver.observe(row);
}
function renderThread(){
 if(!list)return;
 const receipt=receiptCopy[lang()]||receiptCopy.en;
 const locale=document.documentElement.lang||'en';
 const dateTime=new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short'});
 const clock=new Intl.DateTimeFormat(locale,{hour:'2-digit',minute:'2-digit'});
 const media=mediaCopy[lang()]||mediaCopy.en;
 const target=(navigator.languages||[navigator.language]).map(value=>value?.split('-')[0]?.toLowerCase()).find(value=>['ru','vi','en'].includes(value))||'en';
 const textTarget=translateCopy[lang()]?lang():target;
 window.ummaConnectMedia.render(list,(state?.messages||[]).filter(m=>!hiddenMessages.has(m.id)),m=>{
  const li=el('li');
  const outgoing=m.direction==='customer';
  li.dataset.direction=m.direction;
  li.dataset.createdAt=m.created_at||'';
  const voice=publicChat&&m.media_kind==='voice'&&m.direction!=='campaign';
  const textBubble=publicChat&&m.body&&!m.media_kind;
  const photo=publicChat&&m.media_kind==='photo';
  const bubble=textBubble||voice||photo;
  const author=outgoing?t(18):m.title||t(19);
  if(bubble)li.classList.add('connect-chat-bubble');
  if(voice)li.classList.add('connect-chat-voice');
  if(textBubble||photo)li.append(textAuthor(author,outgoing));
  else if(!publicChat||(!outgoing&&!voice))li.append(el('strong',author));
  if(m.direction!=='campaign'&&m.body==='◉ Видеосообщение')li.classList.add('connect-video-note');
  else if(m.body&&(m.media_kind||outgoing))li.append(el('div',m.body));
  else if(m.body){
   const [translateLabel,loading,error]=translateCopy[lang()]||translateCopy.en;
   const load=publicChat?()=>translateChat(m.id,textTarget):()=>window.ummaLocalTranslate.translate(m.body,textTarget).then(text=>({text})).catch(()=>translateChat(m.id,textTarget));
   li.append(window.ummaConnectMedia.translatedText(m.body,textTarget,load,translateLabel,{loading,error}));
  }
  let voicePlayer;
  if(m.media_kind){
   const load=async()=> (await api('mediaGet',{messageId:m.id})).url;
   const avatar=outgoing?profilePhoto():brandAvatar;
   if(voice)voicePlayer=window.ummaConnectMedia.publicVoice(load,media.error,{lang:lang(),avatar});
   li.append(voicePlayer||(m.media_kind==='album'?window.ummaConnectMedia.inlineAlbum(media,load):m.direction!=='campaign'&&m.media_kind==='video'&&m.body==='◉ Видеосообщение'
    ?window.ummaConnectMedia.videoCircle(load,media.error)
    :window.ummaConnectMedia.inlineAttachment(m.media_kind,media[m.media_kind],load,media.error)));
  }
  if(!outgoing&&m.media_kind==='voice'&&typeof state.voiceTranslation==='boolean'){
   li.append(window.ummaConnectMedia.voiceTranslation(lang(),target,
    async(source)=>{const media=await api('mediaGet',{messageId:m.id});return window.ummaLocalTranslate.voice(media.url,target,source);},true));
  }
  const timestamp=Number.isFinite(Date.parse(m.created_at))?dateTime.format(new Date(m.created_at)):'';
  const meta=publicChat?el('div',null,'connect-message-meta'):li;
  const time=el('small',bubble&&timestamp?clock.format(new Date(m.created_at)):timestamp);
  time.title=timestamp;
  meta.append(time);
  if(outgoing)meta.append(el('small',null,'connect-receipt'));
  if(publicChat)(voicePlayer||li).append(meta);
  if(publicChat)messageMenu(bubble?meta:li,m,bubble);
  return li;
 },(m,row)=>{
  if(publicChat){
   const marker=row.querySelector('.connect-receipt');
   const read=!!m.read_at,delivered=!!m.delivered_at;
   const label=read?receipt[1]:delivered?'Доставлено':receipt[0];
   if(marker){
    marker.title=label;
    marker.setAttribute('aria-label',label);
    marker.dataset.read=String(read);
    marker.style.color=read?'#34B7F1':'#89979B';
    marker.style.fontWeight='700';
    marker.style.letterSpacing='-3px';
    marker.style.paddingRight='3px';
   }
   return read||delivered?'✓✓':'✓';
  }
  return m.read_at?receipt[1]+' · '+dateTime.format(new Date(m.read_at)):receipt[0];
 });
 if(publicChat)refreshTextAvatars();
 targetCard=window.ummaOrderInbox?.renderChatFeed?.(list,orderTarget);
 if(!list.children.length)list.append(el('li',t(12),'connect-empty'));
 if(publicChat){
  syncChatResizeObserver();
  syncThreadScroll();
 }
 badge();
}
async function markRead(){
 const latest=unread().at(-1);
 if(reading||!latest||!dialog?.open||document.hidden)return;
 reading=true;
 try{
  // The read endpoint serializes the cutoff to milliseconds. Round up only
  // when the database timestamp has a nonzero fraction of a millisecond.
  const createdAt=latest.created_at;
  const hasSubMillisecondPrecision=/\.\d{3}\d*[1-9]\d*(?:Z|[+-]\d{2}:\d{2})$/.test(createdAt);
  const before=hasSubMillisecondPrecision?new Date(Date.parse(createdAt)+1).toISOString():createdAt;
  state=await api('read',{before});
  if(dialog.open&&!document.hidden)renderThread();else badge();
 }catch{}finally{reading=false;}
}
const setupHost=document.getElementById('replyNotificationsSetup');
const setupButton=el('button',null,'primary'),later=el('button',null,'plain-btn');
const setupStatus=el('p'),setupOffers=el('input'),setupOffersText=el('span');
const setupKey='umma:menu:offers-setup-completed:v1';
const legacySetupKey='umma:reply-notifications:setup-dismissed';
let dismissed=false,offersSetupCompleted=false,setupReady=false;
try{
 dismissed=localStorage.getItem(legacySetupKey)==='1';
 offersSetupCompleted=localStorage.getItem(setupKey)==='1';
}catch{}
const pushSupported=()=> 'Notification'in window&&'PushManager'in window&&'serviceWorker'in navigator;
function completeOffersSetup(){
 offersSetupCompleted=true;
 try{localStorage.setItem(setupKey,'1');}catch{}
}
function dismissSetup(){
 dismissed=true;
 try{localStorage.setItem(legacySetupKey,'1');}catch{}
 completeOffersSetup();
}
function renderSetup(){
 if(!setupHost)return;
 const [hint,laterText]=setupCopy[lang()]||setupCopy.en;
 const [title]=settingsCopy[lang()]||settingsCopy.en;
 setupHost.querySelector('h2').textContent=title;
 setupHost.querySelector('#cafeOffersHint').textContent=hint;
 setupOffersText.textContent=t(5);
 setupButton.textContent=t(7);
 later.textContent=laterText;
 if(!setupReady||offersSetupCompleted||document.hidden||busy||!pushSupported()||
    Notification.permission==='denied'||(token&&!state)||document.querySelector('dialog[open]')||
    (state?.client?.promotions&&state.client.pushEnabled&&Notification.permission==='granted'&&hasBrowserPush!==false))return;
 setupOffers.checked=state?.client?.promotions===true;
 setupButton.disabled=!setupOffers.checked;
 setupHost.showModal();
}
async function run(fn,feedback=status,showProgress=true){
 if(busy)return;
 busy=true;await refreshing;
 const buttons=[...(dialog?.querySelectorAll('button')||[]),...(profileSettings?.querySelectorAll('button[role=switch]')||[]),setupButton,later];
 buttons.forEach(b=>b.disabled=true);feedback.textContent=showProgress?t(17):'';
 try{await fn();}catch(e){feedback.textContent=e.message||t(16);}
 finally{
  busy=false;buttons.forEach(b=>b.disabled=false);
  setupOffers.disabled=false;
  setupButton.disabled=!setupOffers.checked;
  renderSetup();
 }
}
async function connect(){
 if(joining)return joining;
 if(token)return;
 token=window.ummaMenuAudience?.identity()||
  Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
 joining=(async()=>{
  try{
   state=await api('join');
   try{localStorage.setItem(KEY,token);}catch{throw Error(t(21));}
   if(publicChat)void window.ummaMenuSyncChatAvatar?.();
  }catch(error){token='';throw error;}
  finally{joining=null;}
 })();
 return joining;
}
async function prepareOrderChat(){
 if(!publicChat||!window.ummaHasGuestOrders?.()||document.hidden)return;
 try{
  await connect();
  await refresh();
 }catch{ /* Ordering is independent of the chat service; retry on resume or the next poll. */ }
}
async function connectForMessage(){
 await connect();
 if(publicChat)void window.ummaMenuSyncChatAvatar?.();
 const profileName=publicChat?window.ummaMenuProfileName?.():null;
 if(profileName!=null&&profileName!==(state?.client?.name||'')){
  state=await api('preferences',{name:profileName,language:lang()});
 }
}
function enablePush(feedback,enableOrderAlerts=feedback===status,subscribeToOffers=false){
 if(busy)return;
 // Only a direct tap can ask for a new browser permission.
 const permission=pushSupported()?(Notification.permission==='granted'?'granted':Notification.requestPermission()):'unsupported';
 void run(async()=>{
  if(await permission!=='granted')throw Error(t(15));
  await navigator.serviceWorker.register(new URL('umma-menu-sw.js',document.baseURI));
  const registration=await Promise.race([navigator.serviceWorker.ready,new Promise((_,reject)=>setTimeout(()=>reject(Error(t(16))),12000))]);
  const r=await fetch('https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-push',{method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(12000),body:JSON.stringify({action:'config'})});
  const config=await r.json();if(!r.ok||!config.publicKey)throw Error(t(16));
  const bytes=Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const subscription=await registration.pushManager.getSubscription()||await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
  await connect();
  state=await api('preferences',{subscription:subscription.toJSON(),language:lang(),...(subscribeToOffers?{promotions:true}:{})});
  hasBrowserPush=true;
  if(feedback===setupStatus){
   completeOffersSetup();
   setupHost.close();
  }
  if(enableOrderAlerts)window.ummaOrderAlerts?.enableGranted?.();
  feedback.textContent=t(14)+' '+notice(2);
  if(dialog)dialog.update?.();else badge();
 },feedback);
}
if(setupHost){
 setupButton.type=later.type='button';
 later.autofocus=true;
 setupOffers.type='checkbox';
 setupOffers.onchange=()=>{setupButton.disabled=!setupOffers.checked;};
 setupStatus.setAttribute('role','status');
 setupButton.onclick=()=>{
  if(!setupOffers.checked||busy)return;
  setupOffers.disabled=true;
  enablePush(setupStatus,false,true);
 };
 later.onclick=()=>{
  completeOffersSetup();
  setupHost.close();
 };
 setupHost.addEventListener('cancel',event=>{
  if(setupOffers.disabled)event.preventDefault();
  else completeOffersSetup();
 });
 const actions=el('div',null,'cafe-offers-actions');
 actions.append(later,setupButton);
 const offersLabel=el('label');
 offersLabel.append(setupOffers,setupOffersText);
 setupHost.querySelector('.cafe-offers-body').append(offersLabel,actions,setupStatus);
 // Let the menu and its installation action appear before opening the offer.
 setTimeout(()=>{setupReady=true;renderSetup();},1800);
 window.addEventListener('appinstalled',renderSetup);
 window.addEventListener('pageshow',renderSetup);
 document.addEventListener('visibilitychange',renderSetup);
 document.addEventListener('close',event=>{
  if(event.target!==setupHost)renderSetup();
 },true);
}
function label(text,input){const l=el('label',text);l.append(input);return l;}
function build(){
 dialog=el('dialog',null,publicChat?'umma-connect umma-connect-chat':'umma-connect');dialog.setAttribute('aria-label',chatTitle());
 if(publicChat){
  dialog.id='customerChatDialog';
  dialog.setAttribute('closedby','closerequest');
  dialog.dataset.chatTheme=savedChatTheme();
 }
 const close=el('button',t(1),'connect-close');close.type='button';close.onclick=()=>dialog.close();const hero=el('div',null,'connect-hero');const heroIcon=el('span','☏','connect-hero-icon');if(connectHost){const logo=el('img');logo.src='logo/assets/umma-icon-192.png';logo.alt='';logo.width=42;logo.height=42;heroIcon.replaceChildren(logo);}heroIcon.setAttribute('aria-hidden','true');const heroText=el('div',null,'connect-hero-copy');heroText.append(el('h2',chatTitle()));if(publicChat){
  close.innerHTML="<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#fff\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M19 12H5\"/><path d=\"m12 19-7-7 7-7\"/></svg>"; for(const [key,value] of Object.entries({display:'inline-flex',alignItems:'center',justifyContent:'center',width:'44px',minWidth:'44px',height:'44px',minHeight:'44px',padding:'0',border:'0',borderRadius:'0',background:'transparent',color:'#fff',flex:'0 0 44px'}))close.style.setProperty(key.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),value,'important');
  close.setAttribute('aria-label',lang()==='ru'?'Назад':lang()==='vi'?'Quay lại':'Back');
  const menuLabel=({ru:'Действия чата',vi:'Tùy chọn trò chuyện'})[lang()]||'Chat options';
  const clearLabel=({ru:'Очистить чат',vi:'Xóa lịch sử trò chuyện'})[lang()]||'Clear chat';
  const chatMenu=el('details',null,'connect-chat-menu');
  const menuToggle=el('summary',null,'connect-chat-menu-toggle');
  menuToggle.setAttribute('aria-label',menuLabel);
  menuToggle.title=menuLabel;
  const menuPanel=el('div',null,'connect-chat-menu-panel');
  const clearButton=el('button',clearLabel,'connect-clear-chat');
  clearButton.type='button';
  const themeLabel=({ru:'Тема чата',vi:'Giao diện trò chuyện'})[lang()]||'Chat theme';
  const themeButton=el('button',({ru:'Тема',vi:'Giao diện'})[lang()]||'Theme','connect-theme-menu-button');
  themeButton.setAttribute('aria-haspopup','dialog');
  themeButton.type='button';
  themeButton.onclick=()=>{
   chatMenu.open=false;
   const modal=el('dialog',null,'connect-theme-dialog');
   modal.setAttribute('aria-label',themeLabel);
   const heading=el('h3',themeLabel);
   const grid=el('div',null,'connect-theme-grid');
   for(const [id,ru,en,vi] of chatThemes){
    const choice=el('button',null,'connect-theme-choice');
    choice.type='button';choice.dataset.chatTheme=id;
    const preview=el('span',null,'connect-theme-preview');
    const name=el('span',lang()==='ru'?ru:lang()==='vi'?vi:en);
    choice.append(preview,name);
    choice.setAttribute('aria-pressed',String(dialog.dataset.chatTheme===id));
    choice.onclick=()=>{
     dialog.dataset.chatTheme=id;
     try{localStorage.setItem(CHAT_THEME_KEY,id);}catch{}
     modal.close();
    };
    grid.append(choice);
   }
   const closeTheme=el('button',lang()==='ru'?'Закрыть':lang()==='vi'?'Đóng':'Close','connect-theme-close');
   closeTheme.type='button';closeTheme.onclick=()=>modal.close();
   modal.append(heading,grid,closeTheme);
   modal.addEventListener('close',()=>{modal.remove();menuToggle.focus();},{once:true});
   document.body.append(modal);modal.showModal();
  };
  menuPanel.append(themeButton);
  menuPanel.append(clearButton);
  chatMenu.append(menuToggle,menuPanel);
  dialog.addEventListener('click',event=>{
   if(chatMenu.open&&!chatMenu.contains(event.target))chatMenu.open=false;
  });
  dialog.addEventListener('keydown',event=>{
   if(event.key!=='Escape'||!chatMenu.open)return;
   event.preventDefault();
   chatMenu.open=false;
   menuToggle.focus();
  });
  dialog.addEventListener('close',()=>{chatMenu.open=false;});
  clearButton.onclick=()=>{
   chatMenu.open=false;
   menuToggle.focus();
   const modal=el('dialog',null,'connect-clear-confirm');
   const heading=el('h3',lang()==='ru'?'Очистить чат?':lang()==='vi'?'Xóa lịch sử trò chuyện?':'Clear chat?');
   const explanation=el('p',lang()==='ru'?'Все сообщения исчезнут только у вас. У UMMA переписка сохранится. Новые сообщения будут приходить как обычно.':lang()==='vi'?'Tin nhắn chỉ biến mất với bạn. UMMA vẫn giữ cuộc trò chuyện.':'Messages will disappear only for you. UMMA will keep the conversation.');
   const cancel=el('button',lang()==='ru'?'Отмена':lang()==='vi'?'Hủy':'Cancel');
   const confirmButton=el('button',lang()==='ru'?'Очистить чат':lang()==='vi'?'Xóa cuộc trò chuyện':'Clear chat','connect-clear-confirm-action');
   cancel.type=confirmButton.type='button';
   cancel.onclick=()=>modal.close();
   confirmButton.onclick=async()=>{
    confirmButton.disabled=true;
    try{
     await messageAction('clear');
     await refreshHidden();
     renderThread();
     modal.close();
    }catch(error){
     confirmButton.disabled=false;
     explanation.textContent=error.message||'Не удалось очистить чат.';
    }
   };
   const actions=el('div',null,'connect-clear-confirm-buttons');
   actions.append(cancel,confirmButton);
   modal.append(heading,explanation,actions);
   modal.addEventListener('close',()=>modal.remove(),{once:true});
   document.body.append(modal);modal.showModal();
  };
  hero.append(close,heroIcon,heroText);
  if(calls)hero.append(calls.buttons());
  hero.append(chatMenu);
  dialog.append(hero);
 }else{
  heroText.append(el('p',t(2)));
  hero.append(heroIcon,heroText,close);
  dialog.append(hero,el('small',t(11)));
 }
 const settingsStatus=profileSettings?.querySelector('[role=status]')||status;
 const join=el('button',t(3),'primary');join.type='button';const content=el('div');join.hidden=!!token;content.hidden=!token;
 join.onclick=()=>run(async()=>{await connect();update();state=await api('preferences',{language:lang()});status.textContent='';});
 promotions=el('input');promotions.type='checkbox';const check=label(t(5),promotions);check.className='connect-check';
 promotions.onchange=()=>{
  if(busy){promotions.checked=state?.client.promotions===true;return;}
  const selected=promotions.checked;
  promotions.disabled=true;
  void run(async()=>{
   try{
    await connect();
    state=await api('preferences',{promotions:selected,language:lang()});
    settingsStatus.textContent=t(13);
   }finally{
    promotions.checked=state?.client.promotions===true;
    promotions.disabled=false;
   }
  },settingsStatus);
 };
 push=el('button',notice(0),publicChat?'plain-btn connect-call-alert-button':'primary');
 push.type='button';
 push.onclick=()=>enablePush(publicChat?status:settingsStatus,!publicChat);
 const off=el('button',t(8),'connect-off');off.type='button';
 const disablePush=()=>run(async()=>{
  state=await api('preferences',{subscription:null});
  dismissSetup();
  settingsStatus.textContent=t(20);
  update();
 },settingsStatus);
 off.onclick=disablePush;
 let pushSwitch,name;
 list=el('ol',null,'connect-thread');list.setAttribute('aria-label',chatTitle());
 if(publicChat){
  if(typeof ResizeObserver==='function')chatResizeObserver=new ResizeObserver(syncThreadScroll);
  list.addEventListener('scroll',()=>{
   if(orderTarget&&Math.abs(list.scrollTop-followedScrollTop)>2){
    orderTarget='';
    targetCard=null;
   }
   const gap=list.scrollHeight-list.clientHeight-list.scrollTop;
   if(gap<=2)list.dataset.followBottom='1';
   else if(list.scrollTop<followedScrollTop-2)list.dataset.followBottom='0';
   followedScrollTop=list.scrollTop;
  },{passive:true});
 }
 const form=el('form'),body=el('textarea');form.className='connect-compose';body.maxLength=2000;const send=el('button',t(10),'primary connect-send');send.type='submit';
 body.addEventListener('input',()=>{pending=null;});
 if(publicChat){
  body.placeholder=({ru:'Сообщение',vi:'Tin nhắn',en:'Message'})[lang()]||'Message';
  body.setAttribute('aria-label',t(9));
  body.rows=1;
  send.textContent='➤';
  send.setAttribute('aria-label',t(10));
  form.append(body,send);
 }else form.append(label(t(9),body),send);
 const composer=window.ummaConnectComposer({lang:lang(),el,form,body,send,status,compact:publicChat,albums:publicChat,onChange:()=>{pending=null;},
  onInstantVideo:publicChat?async file=>{
   if(busy)throw Error(t(16));
   const requestKey=crypto.randomUUID();
   sending(true);
   try{
    await connectForMessage();
    await window.ummaConnectMedia.upload(API,{'X-Umma-Token':token},{file,kind:'video'},requestKey,'◉ Видеосообщение',composer.error);
    await refreshHidden();
    state=await api('list');
    renderThread();
    followLatestMessage();
    status.textContent='';
   }finally{sending(false);}
  }:null});
 function sending(value){
  composer.busy(value);
  if(!publicChat)return;
  if(value){
   status.textContent='';
   send.setAttribute('aria-busy','true');
   if(composer.draft?.kind!=='voice')send.hidden=false;
  }else send.removeAttribute('aria-busy');
 }
 form.onsubmit=e=>{
  e.preventDefault();
  if(busy||composer.recording||(!body.value.trim()&&!composer.draft))return;
  pending=pending||{requestKey:crypto.randomUUID(),body:body.value.trim()};
  const draft=composer.draft;
  sending(true);
  void run(async()=>{
   if(publicChat)await connectForMessage();
   if(draft){
    await window.ummaConnectMedia.upload(API,{'X-Umma-Token':token},draft,pending.requestKey,pending.body,composer.error);
   }else state=await api('send',pending);
   body.value='';
   composer.clear();
   pending=null;
   status.textContent=publicChat?'':push.hidden?t(13):notice(1);
   if(draft){
    try{state=await api('list');}catch{setTimeout(refresh,0);}
   }
   renderThread();
   if(publicChat)followLatestMessage();
   await markRead();
  },status,!publicChat).finally(()=>sending(false));
 };
 if(publicChat){
  if(profileSettings){
   const [offersTitle,offersHint,pushTitle,pushHint]=settingsCopy[lang()]||settingsCopy.en;
   const notificationText=(title,hint,id)=>{
    const text=el('span',null,'chat-setting-copy');
    const label=el('strong',title);label.id=id;
    const description=el('small',hint);description.id=id+'Hint';
    text.append(label,description);
    return text;
   };
   const offersText=notificationText(offersTitle,offersHint,'customerChatOffers');
   promotions.setAttribute('role','switch');
   promotions.setAttribute('aria-labelledby','customerChatOffers');
   promotions.setAttribute('aria-describedby','customerChatOffersHint');
   check.className='chat-setting-row';
   check.replaceChildren(offersText,promotions,el('span',null,'chat-setting-track'));

   pushSwitch=el('button',null,'chat-setting-row');
   pushSwitch.type='button';
   pushSwitch.setAttribute('role','switch');
   pushSwitch.setAttribute('aria-checked','false');
   pushSwitch.setAttribute('aria-labelledby','customerChatPush');
   pushSwitch.setAttribute('aria-describedby','customerChatPushHint');
   pushSwitch.append(notificationText(pushTitle,pushHint,'customerChatPush'),el('span',null,'chat-setting-track'));
   pushSwitch.onclick=()=>state?.client?.pushEnabled&&hasBrowserPush!==false&&window.Notification?.permission==='granted'
    ?disablePush():enablePush(settingsStatus,false);
   profileSettings.querySelector('.chat-settings-notifications').replaceChildren(check,pushSwitch);
  }
  content.className='connect-chat-content';
  const wallpaper=el('div',null,'connect-chat-wallpaper');
  wallpaper.append(list);
  content.append(wallpaper,connectionStatus,push,status,form);
  dialog.append(join,content);
 }else{
  const settings=el('section',null,'connect-settings');
  const actions=el('div',null,'connect-actions');
  name=el('input');
  name.maxLength=80;
  name.autocomplete='given-name';
  const save=el('button',t(6),'connect-save');
  save.type='button';
  save.onclick=()=>run(async()=>{
   await connect();
   state=await api('preferences',{name:name.value,language:lang()});
   settingsStatus.textContent=t(13);
   update();
  },settingsStatus);
  actions.append(save,off);
  settings.append(label(t(4),name),check,actions);
  const heading=el('h3',lang()==='ru'?'Ваши сообщения':lang()==='vi'?'Tin nhắn của bạn':'Your messages','connect-messages-heading');
  content.append(settings,heading,list,form);
  dialog.append(join,push,content,connectionStatus,status);
 }
 document.body.append(dialog);
 dialog.addEventListener('close',()=>{
  if(dialog.open)return;
  if(publicChat){
   chatResizeObserver?.disconnect();
   orderTarget='';
   targetCard=null;
   try{sessionStorage.removeItem(CHAT_OPEN_KEY);}catch{}
  }
  composer.close();
  list.querySelectorAll('audio,video').forEach(media=>media.pause());
  if(publicChat){
   window.dispatchEvent(new Event('umma:chat-visibility'));
   const focus=document.activeElement;
   if(focus===document.body||dialog.contains(focus)){
    const target=button.closest('dialog')?.open?button:document.getElementById('customerMessagesButton');
    target?.focus({preventScroll:true});
   }
  }else button.focus();
 });
 function updateProfileSettings(){
  if(!promotions.disabled)promotions.checked=state?.client?.promotions===true;
  const subscribed=state?.client?.pushEnabled===true&&window.Notification?.permission==='granted';
  pushSwitch?.setAttribute('aria-checked',String(subscribed&&hasBrowserPush!==false));
 }
 function update(){
  join.hidden=publicChat||!!token;
  content.hidden=!publicChat&&!token;
  if(publicChat)content.insertBefore(status,form);
  if(name)name.value=state?.client?.name||'';
  updateProfileSettings();
  const subscribed=state?.client?.pushEnabled===true&&window.Notification?.permission==='granted';
  off.hidden=!state?.client.pushEnabled;
  if(publicChat)syncPushButton();else push.hidden=subscribed;
  renderThread();
 }
 dialog.update=update;
 dialog.updateProfileSettings=updateProfileSettings;
 dialog.releaseDraft=()=>composer.clear();
}
async function open(){
 if(!dialog)build();
 if(!dialog.open){
  if(publicChat){
   dialog.show();
   dialog.querySelector('.connect-close').focus({preventScroll:true});
   try{sessionStorage.setItem(CHAT_OPEN_KEY,'1');}catch{}
   window.dispatchEvent(new Event('umma:chat-visibility'));
  }else dialog.showModal();
  status.textContent='';
  dialog.update();
  if(publicChat&&!orderTarget)followLatestMessage();
 }
 await refresh();
}
function openOrderNotification(number){
 orderTarget=/^\d{1,20}$/.test(number)?number:'';
 window.dispatchEvent(new Event('umma:order-chat-open'));
 if(dialog?.open){
  if(!orderTarget)followLatestMessage();
  renderThread();
 }
 void open();
}
button.addEventListener('click',inspectBrowserPush);
 window.addEventListener('pageshow',inspectBrowserPush);
 button.onclick=open;
 window.ummaCustomerConnect={open,close:()=>dialog?.close(),prepareOrderChat,
 async sendInquiry(request,beforeOpen,confirmation){
  if(!publicChat||busy)throw Error(t(16));
  if(!dialog)build();
  let sent=false;
  await run(async()=>{
   await connectForMessage();
   state=await api('send',request);
   sent=true;
  },status,false);
  if(!sent)throw Error(t(16));
  beforeOpen();
  void open();
  renderThread();
  followLatestMessage();
  status.textContent=confirmation;
 },openDraft(text,beforeOpen){
  if(!dialog)build();
  const field=dialog.querySelector('.connect-compose textarea');
  if(!field)return false;
  const previous=field.value;
  const alreadyPresent=previous.includes(text);
  const draft=previous.trim()?previous+'\n\n'+text:text;
  if(beforeOpen&&!alreadyPresent&&draft.length>field.maxLength)return false;
  beforeOpen?.();
  void open();
  if(draft.length<=field.maxLength&&!alreadyPresent){
   field.value=draft;
   field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  field.focus({preventScroll:true});
  return alreadyPresent||draft.length<=field.maxLength;
 }};
window.addEventListener('umma:order-feed-change',()=>{if(dialog?.open)renderThread();badge();});
async function openProfileSettings(){
 if(!customerProfile?.open||!profileSettings)return;
 if(!dialog)build();
 profileSettings.querySelector('[role=status]').textContent='';
 dialog.updateProfileSettings();
 await Promise.all([refresh(),inspectBrowserPush()]);
 if(customerProfile.open)dialog?.updateProfileSettings?.();
}
if(customerProfile&&profileSettings){
 new MutationObserver(()=>{
  if(customerProfile.open)void openProfileSettings();
 }).observe(customerProfile,{attributes:true,attributeFilter:['open']});
 if(customerProfile.open)void openProfileSettings();
}
window.addEventListener('umma-menu:languagechange',()=>{if(dialog&&!dialog.open){dialog.releaseDraft();window.ummaConnectMedia.releaseAlbums(list);dialog.remove();dialog=null;}else if(dialog){window.ummaConnectMedia.releaseAlbums(list);list.replaceChildren();renderThread();}if(customerProfile?.open)void openProfileSettings();badge();renderSetup();});
navigator.serviceWorker?.addEventListener('message',e=>{
 if(e.data?.type==='UMMA_CONNECT_PUSH')void refresh();
 if(e.data?.type==='UMMA_OPEN_CONNECT'){
  window.dispatchEvent(new Event('umma:open-cafe-chat'));
  void open();
 }
 if(publicChat&&e.data?.type==='UMMA_OPEN_INBOX')openOrderNotification();
});
navigator.serviceWorker?.addEventListener('controllerchange',badge);
window.addEventListener('pageshow',refresh);window.addEventListener('online',refresh);window.addEventListener('offline',showReconnect);document.addEventListener('visibilitychange',refresh);document.addEventListener('umma:connect-realtime',()=>void refresh());setInterval(()=>{if(publicChat&&!token)void prepareOrderChat();else void refresh();},15000);void refresh();
if(publicChat)void prepareOrderChat();
let resumeChat=false;
if(publicChat){try{resumeChat=sessionStorage.getItem(CHAT_OPEN_KEY)==='1';}catch{}}
const launchURL=new URL(location.href);
const orderFromLink=publicChat&&launchURL.searchParams.has('messages');
const openFromLink=launchURL.searchParams.has('connect');
const linkedOrder=launchURL.searchParams.get('order');
if(orderFromLink||openFromLink){
 launchURL.searchParams.delete('connect');
 if(orderFromLink){
  launchURL.searchParams.delete('messages');
  launchURL.searchParams.delete('order');
 }
 history.replaceState(history.state,'',launchURL);
}
if(orderFromLink)openOrderNotification(linkedOrder);
else if(openFromLink||(resumeChat&&!launchURL.searchParams.has('courierChat')))void open();
})();

