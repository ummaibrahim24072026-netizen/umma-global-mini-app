import {JSDOM} from 'jsdom';import {readFileSync,writeFileSync,mkdirSync,cpSync} from 'node:fs';import assert from 'node:assert/strict';
const html=readFileSync('menu/index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'');const dom=new JSDOM(html,{runScripts:'outside-only',pretendToBeVisual:true,url:'https://qa.invalid/menu/'}),w=dom.window,d=w.document;w.HTMLDialogElement.prototype.show=function(){this.open=true;};w.HTMLDialogElement.prototype.showModal=function(){this.open=true;this.dataset.testModal="true";};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
const inbox=d.getElementById('customerMessages');
const trigger=d.getElementById('customerMessagesButton');
w.localStorage.setItem('umma:connect:token:v1','a'.repeat(64));
w.AbortSignal=AbortSignal;
w.Notification=class {static permission='granted';};
w.PushManager=class {};
const workerListeners=[];
Object.defineProperty(w.navigator,'serviceWorker',{value:{
 addEventListener(type, listener){if(type==='message')workerListeners.push(listener);},
 async getRegistration(){
  return {pushManager:{async getSubscription(){
   return {async unsubscribe(){throw Error('Order notifications share the browser subscription');}};
  }}};
 }
}});
const observedChatRows=new Set();
let notifyChatResize;
w.ResizeObserver=class{
 constructor(callback){this.callback=callback;this.nodes=new Set();}
 observe(node){
  if(!node.closest('#customerChatDialog'))return;
  notifyChatResize=this.callback;
  this.nodes.add(node);observedChatRows.add(node);
 }
 disconnect(){
  for(const node of this.nodes)observedChatRows.delete(node);
  this.nodes.clear();
 }
};
const staffReplies=[
 {id:'reply-1',direction:'staff',body:'Первый ответ',created_at:'2026-11-07T12:00:00Z'},
 {id:'reply-2',direction:'staff',body:'Второй ответ',created_at:'2026-11-07T12:01:00Z'}
];
const profileClient={name:'Тест',promotions:true,pushEnabled:true};
const senderNames=[];
w.ummaMenuI18n={language:'ru',t:key=>key};
w.eval(readFileSync('js/cafe/public-menu-profile-name.js','utf8'));
const receipt={id:'10000000-0000-4000-8000-000000000053',requestKey:'20000000-0000-4000-8000-000000000053',orderNumber:53};
let photoKinds=['pickup'],courierUnread=0,courierArchived=false;
w.ummaCourierReceipts=()=>[receipt];
const photoRequests=[];
w.fetch=async(_url, options)=>{
 const request=JSON.parse(options.body);
 const {action,name,promotions,subscription}=request;
 if(action==='preview'||(action==='list'&&request.orderId)){
  assert.equal(request.orderId,receipt.id);
  assert.equal(request.requestKey,receipt.requestKey);
  if(action==='preview')return new Response(JSON.stringify({ok:true,unread:courierUnread,archived:courierArchived,
   lastMessage:{kind:'text',text:'Курьер у входа',at:'2026-11-07T12:01:00Z'}}));
  courierUnread=0;
  return new Response(JSON.stringify({ok:true,context:{role:'customer',orderNumber:53,threadKey:'order-53',canSend:!courierArchived,archived:courierArchived},
   messages:[{id:'courier-reply',seq:1,kind:'text',text:'Курьер у входа',createdAt:'2026-11-07T12:01:00Z',own:false,language:'ru'}]}));
 }
 if(action==='receiptPhotos'){
  assert.equal(request.orderId,receipt.id);
  assert.equal(request.requestKey,receipt.requestKey);
  photoRequests.push(request.kind??'list');
  return new Response(JSON.stringify(request.kind?
   {ok:true,mediaUrl:'https://storage.qa.invalid/'+request.kind+'.jpg'}:{ok:true,kinds:photoKinds}));
 }
 if(action==='preferences'&&typeof name==='string')profileClient.name=name;
 if(action==='preferences'&&typeof promotions==='boolean')profileClient.promotions=promotions;
 if(action==='preferences'&&subscription===null)profileClient.pushEnabled=false;
 if(action==='send')senderNames.push(profileClient.name);
 if(action==='read')for(const message of staffReplies)message.read_at='2026-11-07T12:02:00Z';
 return new Response(JSON.stringify({ok:true,client:profileClient,messages:staffReplies}));
};
for(const script of ['delivery-chat','order-inbox','connect-media','connect-composer','customer-connect','customer-messages']){
 w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
}
w.ummaOrderInbox.photoReceipt(number=>number==='53'?receipt:undefined);
const button=d.querySelector('#orderInboxHost button');
const chat=d.querySelector('#customerConnectHost button');
const badge=element=>element.querySelector('.messages-unread');
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
await flush();
assert.equal(badge(trigger).textContent,'2');
assert.equal(badge(chat).textContent,'2');
const chatPreview=()=>chat.querySelector('.delivery-thread-preview').textContent;
const chatTime=()=>chat.querySelector('time').dateTime;
assert.equal(chatPreview(),'Второй ответ');
assert.equal(button.hidden,true);
assert.equal(button.parentElement.id,'orderInboxHost');
assert.equal(button.closest('dialog'),inbox);
assert.equal(trigger.closest('.customer-actions').querySelectorAll('button[aria-controls="customerMessages"]').length,1);
w.ummaOrderInbox.publish({id:'demo',orderNumber:52,status:'pending',eventAt:'2026-11-08T13:00:00Z'});
assert.equal(chatPreview(),'Заказ оформлен · №52');
assert.equal(chatTime(),'2026-11-08T13:00:00.000Z');
assert.equal(badge(chat).textContent,'3');
assert.equal(badge(trigger).textContent,'3');
w.ummaOrderInbox.publish({id:'demo',orderNumber:52,status:'preparing',paymentStatus:'paid'});
assert.equal(badge(chat).textContent,'5');
assert.equal(badge(trigger).textContent,'5');
trigger.click();
assert.ok(inbox.open);
chat.click();
await flush();
const chatDialog=d.getElementById('customerChatDialog');
assert.equal(inbox.open,true);
assert.ok(chatDialog.open);
assert.equal(chatDialog.dataset.testModal,undefined);
assert.equal(w.sessionStorage.getItem('umma:chat:open'),'1');
assert.equal(d.querySelector('.umma-connect-chat .connect-settings'),null);
assert.equal(d.querySelector('.connect-settings-toggle'),null);
assert.ok(badge(chat).hidden);
assert.equal(button.dataset.unread,'0','Order updates shown in the chat are marked read there.');
assert.ok(badge(trigger).hidden, 'Opening Messages clears both kinds of unread updates.');
assert.equal(badge(trigger).textContent,'');
const inboxStorageKey='umma:order-inbox:v1';
const readInbox=()=>JSON.parse(w.localStorage.getItem(inboxStorageKey));
assert.ok(readInbox().messages.every(message=>message.at<=readInbox().readAt),
 'Read order updates stay cleared after a reload.');
const orderCard=number=>chatDialog.querySelector('.umma-chat-order-card[data-order-id="'+number+'"]');
assert.match(orderCard(52).textContent,/Заказ №52.*Готовится/);
assert.ok(chatDialog.querySelector('textarea'));
let selectedOrder;
w.addEventListener('umma:open-specific-order',event=>{selectedOrder=event.detail.orderId;});
orderCard(52).querySelector('.umma-chat-order-action').click();
assert.equal(selectedOrder,'52');
w.ummaOrderInbox.publish({
 orderNumber:52,status:'ready',eventAt:new Date(readInbox().readAt+1000).toISOString()
});
assert.ok(badge(trigger).hidden, 'Updates displayed in the open chat leave the count cleared.');
assert.match(orderCard(52).textContent,/Заказ готов/);
w.ummaOrderInbox.publish({
 orderNumber:52,status:'completed',eventAt:new Date(readInbox().readAt+1000).toISOString()
});
assert.ok(orderCard(52).classList.contains('umma-chat-order-card--finished'));
const toggle=orderCard(52).querySelector('[aria-expanded=false]');
assert.equal(toggle.textContent,'Показать этапы');
toggle.click();
assert.equal(toggle.textContent,'Скрыть этапы');
const stages=number=>orderCard(number).querySelector('.umma-order-stages');
assert.deepEqual([...stages(52).children].map(row=>row.dataset.stage),['pending','confirmed','preparing','paid','ready','completed']);
assert.ok([...stages(52).children].every(row=>row.dataset.state==='done'));
assert.equal(stages(52).querySelector('[data-stage=confirmed] time'),null,'inferred stages have no fabricated time');
assert.ok(stages(52).querySelector('[data-stage=completed] time'));
w.ummaOrderInbox.publish({orderNumber:53,orderType:'delivery',status:'pending',deliveryStatus:'waiting_courier'});
const courierChip=()=>orderCard(53).querySelector('[data-courier-chat-order]');
assert.equal(courierChip(),null,'the order card has no courier link before pickup');
w.ummaOrderInbox.publish({orderNumber:53,status:'ready',deliveryStatus:'picked_up'});
assert.equal(courierChip().parentElement.dataset.stage,'picked_up');
assert.match(courierChip().textContent,/Чат с курьером/);
assert.equal(orderCard(52).querySelector('[data-courier-chat-order]'),null);
orderCard(53).querySelector('.umma-chat-order-toggle').click();
assert.equal(courierChip().parentElement,orderCard(53),'collapsed stages preserve the order chat shortcut');
orderCard(53).querySelector('.umma-chat-order-toggle').click();
assert.equal(courierChip().parentElement.dataset.stage,'picked_up');
assert.match(orderCard(53).textContent,/Курьер забрал заказ/);
assert.equal(stages(53).querySelector('[aria-current=step]').dataset.stage,'picked_up');
assert.equal(stages(53).querySelector('[data-stage=delivered]').dataset.state,'upcoming');
await flush();
const stagePhoto=(stage)=>stages(53).querySelector('[data-stage='+stage+'] .umma-order-stage-photo');
assert.equal(stagePhoto('picked_up').textContent,'Открыть фото');
assert.equal(stagePhoto('delivered'),null);
stagePhoto('picked_up').click();
await flush();
const viewer=()=>d.querySelector('.chat-photo-viewer');
assert.equal(viewer().querySelector('img').src,'https://storage.qa.invalid/pickup.jpg');
assert.equal(viewer().getAttribute('aria-label'),'Курьер забрал заказ');
viewer().querySelector('button').click();
assert.equal(d.activeElement,stagePhoto('picked_up'));
photoKinds=['pickup','handover'];
assert.equal(stages(52).hidden,false,'a user-expanded card stays open through background updates');
// The receipt can report completion while still carrying the previous delivery status.
w.ummaOrderInbox.publish({orderNumber:53,status:'completed',deliveryStatus:'picked_up'});
assert.ok(orderCard(53).classList.contains('umma-chat-order-card--finished'));
assert.match(orderCard(53).textContent,/Заказ доставлен/);
await flush();
assert.equal(stages(53).hidden,false,'delivery leaves the active card expanded');
assert.ok(stagePhoto('picked_up'));
assert.equal(stages(53).querySelector('[data-stage=delivered]').dataset.state,'done');
assert.equal(stages(53).querySelector('[data-stage=delivered] time'),null);
stagePhoto('delivered').click();
await flush();
assert.equal(viewer().querySelector('img').src,'https://storage.qa.invalid/handover.jpg');
assert.equal(viewer().getAttribute('aria-label'),'Заказ доставлен');
viewer().querySelector('button').click();
assert.deepEqual(photoRequests,['list','pickup','list','handover']);
w.ummaOrderInbox.publish({orderNumber:53,status:'completed',deliveryStatus:'delivered'});
assert.equal(stages(53).querySelectorAll('[data-stage=delivered]').length,1);
assert.ok(stages(53).querySelector('[data-stage=delivered] time'));
assert.ok(stagePhoto('delivered'));
assert.doesNotMatch(w.localStorage.getItem(inboxStorageKey),/storage\.qa\.invalid/);
await flush();
courierUnread=1;
for(const listener of workerListeners)listener({data:{type:'UMMA_COURIER_PUSH'}});
await flush();
assert.equal(badge(courierChip()).textContent,'1');
assert.equal(courierChip().querySelector('small').textContent,'Курьер у входа');
courierChip().click();
await flush();
assert.ok(chatDialog.open,'the order chat stays open below the courier dialog');
assert.match(d.querySelector('.delivery-chat-dialog h2').textContent,/№53/);
assert.ok(badge(courierChip()).hidden);
const previousChip=courierChip();
w.ummaOrderInbox.renderChatFeed(chatDialog.querySelector('.connect-thread'));
assert.notEqual(courierChip(),previousChip,'simulate rebuilding the order card while viewing the courier chat');
w.ummaDeliveryChat.dismiss();
assert.equal(d.activeElement,courierChip(),'back returns focus to the same order shortcut');
w.ummaOrderInbox.publish({orderNumber:54,status:'confirmed',paymentStatus:'paid'});
w.ummaOrderInbox.publish({orderNumber:54,status:'cancelled'});
w.ummaOrderInbox.publish({orderNumber:54,status:'cancelled',paymentStatus:'refunded',eventAt:new Date(Date.now()+1000).toISOString()});
assert.match(orderCard(54).textContent,/Заказ отменён/);
orderCard(54).querySelector('.umma-chat-order-toggle').click();
assert.deepEqual([...stages(54).children].map(row=>row.dataset.stage),['pending','confirmed','paid','cancelled','refunded']);
assert.equal(stages(54).querySelector('[data-stage=confirmed]').dataset.state,'done');
assert.equal(stages(54).querySelector('[aria-current=step]').dataset.stage,'cancelled');
const thread=chatDialog.querySelector('.connect-thread');
let scrollHeight=1000,clientHeight=400,scrollTop=0;
Object.defineProperties(thread,{
 scrollHeight:{get:()=>scrollHeight},
 clientHeight:{get:()=>clientHeight},
 scrollTop:{get:()=>scrollTop,set:value=>{scrollTop=Math.max(0,Math.min(value,scrollHeight-clientHeight));}}
});
chatDialog.close();
w.ummaOrderInbox.publish({
 orderNumber:55,status:'pending',eventAt:new Date(readInbox().readAt+1000).toISOString()
});
assert.equal(badge(trigger).textContent,'1','An update arriving after closing Messages has a badge.');
trigger.click();
assert.ok(inbox.open);
chat.click();
await flush();
assert.ok(badge(trigger).hidden,'Reopening Messages clears the new update.');
assert.equal(thread.scrollTop,600,'Opening the chat shows the end of the thread.');
const lastCard=orderCard(54);
assert.ok(observedChatRows.has(thread));
assert.ok(observedChatRows.has(lastCard),'Observe cards even when the thread height stays fixed.');
scrollHeight+=110;
notifyChatResize();
assert.equal(thread.scrollTop,710,'A card that grows remains fully in view.');
clientHeight-=60;
notifyChatResize();
assert.equal(thread.scrollTop,770,'A smaller viewport keeps the card above the composer.');
thread.scrollTop=300;
thread.dispatchEvent(new w.Event('scroll'));
scrollHeight+=40;
notifyChatResize();
assert.equal(thread.scrollTop,300,'Resizing respects manual scrolling into chat history.');
thread.scrollTop=scrollHeight;
thread.dispatchEvent(new w.Event('scroll'));
scrollHeight+=40;
notifyChatResize();
assert.equal(thread.scrollTop,850,'Returning to the bottom resumes following the latest card.');
chatDialog.close();
assert.equal(w.sessionStorage.getItem('umma:chat:open'),null);
assert.equal(inbox.open,true);
inbox.close();
courierUnread=1;
for(const listener of workerListeners)listener({data:{type:'UMMA_COURIER_PUSH'}});
await flush();
const courierRow=d.querySelector('#customerCourierChats button');
assert.match(courierRow.textContent,/Курьер · Заказ №53/);
assert.equal(badge(courierRow).textContent,'1');
assert.equal(badge(trigger).textContent,'1');
assert.equal(d.getElementById('customerCourierAlert').hidden,false);
d.getElementById('customerCourierAlert').click();
await flush();
const courierDialog=d.querySelector('.delivery-chat-dialog');
assert.match(courierDialog.textContent,/Курьер у входа/);
assert.ok(badge(courierRow).hidden);
assert.ok(badge(trigger).hidden);
w.ummaDeliveryChat.dismiss();
for(const listener of workerListeners)listener({data:{type:'UMMA_OPEN_COURIER',orderId:receipt.id}});
await flush();
assert.match(d.querySelector('.delivery-chat-dialog').textContent,/Курьер у входа/);
w.ummaDeliveryChat.dismiss();
courierArchived=true;
w.dispatchEvent(new w.Event('umma:order-feed-change'));
await flush();
const savedChats=d.querySelector('#customerSavedChats details');
assert.equal(savedChats.hidden,false);
assert.equal(d.querySelector('#customerCourierChats button'),null);
assert.equal(savedChats.querySelector('button'),courierRow);
savedChats.open=true;
courierRow.click();
await flush();
assert.ok(d.querySelector('.chat-compose').hidden);
assert.match(d.querySelector('.chat-note').textContent,/только чтение/);
w.ummaDeliveryChat.dismiss();
w.ummaOrderInbox.open();
const notifications=d.querySelector('dialog[data-umma-inbox]');
assert.ok(notifications.open);
assert.ok(notifications.matches('.customer-section'));
assert.equal(notifications.dataset.testModal,undefined);
assert.equal(inbox.inert,true);
assert.equal(d.activeElement.id,'ummaOrderInboxTitle');
assert.equal(button.hidden,true);
assert.ok(badge(trigger).hidden);
notifications.close();
assert.equal(button.parentElement.id,'orderInboxHost');
assert.equal(inbox.inert,false);
d.getElementById('customerProfile').show();
d.getElementById('openChatSettings').click();
await flush();
const settings=d.getElementById('customerChatSettings');
assert.ok(settings.open);
assert.ok(settings.matches('.customer-section'));
assert.equal(settings.dataset.testModal,undefined);
assert.equal(settings.querySelector('input:not([type=checkbox])'),null);
const promotions=settings.querySelector('input[role=switch]');
assert.equal(promotions.checked,true);
promotions.click();
await flush();
assert.equal(profileClient.promotions,false);
const pushSwitch=settings.querySelector('button[role=switch]');
assert.equal(pushSwitch.getAttribute('aria-checked'),'true');
pushSwitch.click();
await flush();
assert.equal(profileClient.pushEnabled,false);
assert.equal(pushSwitch.getAttribute('aria-checked'),'false');
assert.equal(profileClient.name,'Тест');
settings.close();
assert.ok(d.getElementById('customerProfile').open);
const name=d.getElementById('profileDisplayName');
name.value='Ибрахим';
name.form.requestSubmit();
d.getElementById('customerProfile').close();
await w.ummaCustomerConnect.open();
const message=chatDialog.querySelector('textarea');
message.value='Тест';
message.form.requestSubmit();
await flush();
assert.deepEqual(senderNames,['Ибрахим']);
name.value='';
name.form.requestSubmit();
message.value='Тест без имени';
message.form.requestSubmit();
await flush();
assert.deepEqual(senderNames,['Ибрахим','']);
chatDialog.close();
const datedThread=d.createElement('ol');
const localTime=(day,hour,minute)=>new Date(2025,10,day,hour,minute).toISOString();
const addDatedMessage=(day,hour,minute,text)=>{
 const row=d.createElement('li');
 row.dataset.createdAt=localTime(day,hour,minute);
 row.textContent=text;
 datedThread.append(row);
};
addDatedMessage(20,23,45,'Перед заказом');
addDatedMessage(21,0,5,'После полуночи');
w.ummaOrderInbox.publish({orderNumber:61,status:'pending',eventAt:localTime(20,23,50)});
w.ummaOrderInbox.publish({orderNumber:62,status:'pending',eventAt:localTime(20,23,55)});
w.ummaOrderInbox.publish({orderNumber:61,status:'completed',eventAt:localTime(21,0,10)});
w.ummaOrderInbox.publish({orderNumber:63,status:'pending',eventAt:localTime(21,0,15)});
for(let refresh=0;refresh<2;refresh++){
 w.ummaOrderInbox.renderChatFeed(datedThread,'61');
 const rows=[...datedThread.children];
 assert.deepEqual(rows.slice(0,7).map(row=>row.matches('.umma-chat-day')?row.firstElementChild.dateTime:row.dataset.orderId||row.textContent),
  ['2025-11-20','Перед заказом','61','62','2025-11-21','После полуночи','63']);
 assert.match(rows[0].textContent,/20 ноября 2025/);
 assert.equal(rows[2].querySelector('[data-stage=pending] time').dateTime,localTime(20,23,50));
}
const voiceAt=new Date(Math.max(Date.now(),readInbox().messages.at(-1).at)+2000);
staffReplies.push({id:'voice-fixture',direction:'staff',media_kind:'voice',created_at:voiceAt.toISOString()});
d.dispatchEvent(new w.Event('umma:connect-realtime'));
await flush();
assert.equal(chatPreview(),'Голосовое сообщение');
assert.equal(chatTime(),voiceAt.toISOString());
const placedAt=new Date(voiceAt.getTime()+1000).toISOString();
w.ummaOrderInbox.publish({orderNumber:392,orderType:'delivery',status:'pending',deliveryStatus:'waiting_courier',eventAt:placedAt});
assert.equal(chatPreview(),'Заказ оформлен · №392','a new order supersedes voice and uses the order-card status');
assert.equal(chatTime(),placedAt);
w.ummaOrderInbox.publish({orderNumber:392,status:'confirmed',eventAt:new Date(voiceAt.getTime()+2000).toISOString()});
assert.equal(chatPreview(),'Кафе приняло заказ · №392');
staffReplies.push({id:'text-fixture',direction:'staff',body:'Спасибо за заказ',created_at:new Date(voiceAt.getTime()+3000).toISOString()});
d.dispatchEvent(new w.Event('umma:connect-realtime'));
await flush();
assert.equal(chatPreview(),'Спасибо за заказ');
// Standalone render of the actual header, with no live server requests or order actions.
d.getElementById('menuLanguage').innerHTML='<option>Русский</option>';d.getElementById('products').innerHTML='<div class="message">Готовые блюда появятся после приёма кухни.</div>';
mkdirSync('preview-dist/menu',{recursive:true});writeFileSync('preview-dist/menu/index.html',dom.serialize());cpSync('css','preview-dist/css',{recursive:true});cpSync('logo','preview-dist/logo',{recursive:true});w.close();console.log('PASS inbox: one Messages entry, both counters clear in the chat, and order timelines.');
