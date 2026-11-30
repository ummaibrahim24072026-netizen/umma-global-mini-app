import {JSDOM,VirtualConsole} from 'jsdom';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
const html=readFileSync('index.html','utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,''),console_=new VirtualConsole();
const dom=new JSDOM(html,{url:'https://isolated-chat.invalid',runScripts:'outside-only',virtualConsole:console_,pretendToBeVisual:true}),w=dom.window,d=w.document;
const tick=()=>new Promise(r=>setImmediate(r));
w.crypto.randomUUID=randomUUID;w.AbortSignal.timeout=()=>undefined;
w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
w.HTMLMediaElement.prototype.pause=function(){};w.URL.createObjectURL=()=> 'blob:isolated-test';w.URL.revokeObjectURL=()=>{};
w.Telegram={WebApp:{initData:'isolated-test',initDataUnsafe:{user:{id:10,language_code:'ru'}}}};
const order=randomUUID(),sent=[],messages=[{id:randomUUID(),seq:1,kind:'text',own:false,text:'<img src=x onerror=alert(1)>',createdAt:new Date().toISOString(),translation:{state:'ready',text:'Я у входа.',attempts:1}},{id:randomUUID(),seq:2,kind:'voice',own:false,text:'',mediaUrl:'https://isolated-chat.invalid/original.webm',createdAt:new Date().toISOString(),translation:{state:'ready',text:'Подойдите ко входу.',transcript:'Come to the entrance.',audioUrl:'https://isolated-chat.invalid/translated.mp3',attempts:1}}];
let lostResponse=true,uploaded=false,canSend=true,reads=0,stops=0,requestMicrophone;
let deliveryPhotos=[],closesAt,checkedAt,archived=false;
let role='customer',resizeThread,scrollSize=980,viewportSize=300;
w.ResizeObserver=class {
 constructor(callback){resizeThread=callback;}
 observe(){}
 disconnect(){}
};
const measureThread=list=>{
 let top=250;
 Object.defineProperties(list,{
  scrollHeight:{get:()=>scrollSize},
  clientHeight:{get:()=>viewportSize},
  scrollTop:{get:()=>top,set:value=>{top=Math.max(0,Math.min(value,scrollSize-viewportSize));}}
 });
 return list;
};
Object.defineProperty(w.navigator,'mediaDevices',{value:{getUserMedia:()=>new Promise(resolve=>{requestMicrophone=resolve;})}});
class Recorder{static isTypeSupported(){return true;}constructor(){this.state='inactive';this.mimeType='audio/webm;codecs=opus';}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new w.Blob(['voice'],{type:'audio/webm'})});this.onstop?.();}}
w.MediaRecorder=Recorder;
w.fetch=async(url,options)=>{
 if(url==='https://isolated-chat.invalid/upload'){uploaded=true;return {ok:true};}
 assert.match(url,/\/delivery-chat$/);const body=JSON.parse(options.body);sent.push(body);
 if(body.action==='list'){reads++;return {ok:true,json:async()=>({ok:true,translationConfigured:true,context:{role,orderNumber:7,canSend,waiting:false,closesAt,checkedAt,archived},messages,deliveryPhotos})};}
 if(body.action==='send'){if(lostResponse){lostResponse=false;throw Error('lost response');}return {ok:true,json:async()=>({ok:true,messageId:randomUUID(),sent:true})};}
 if(body.action==='prepare')return {ok:true,json:async()=>({ok:true,sent:false,messageId:'prepared-message',uploadUrl:'https://isolated-chat.invalid/upload'})};
 if(body.action==='finish')return {ok:uploaded,json:async()=>uploaded?{ok:true,sent:true}:{ok:false,code:'CHAT_UPLOAD',error:'upload pending'}};
 return {ok:true,json:async()=>({ok:true,state:'ready'})};
};
try{
 for(const script of ['connect-media','connect-composer','delivery-chat'])w.eval(readFileSync('js/cafe/'+script+'.js','utf8'));
 w.eval(readFileSync('js/core/navigation.js','utf8'));
 const opener=d.createElement('button');d.body.append(opener);w.ummaDeliveryChat.open(order,opener);await tick();
 const dialog=d.querySelector('.delivery-chat-dialog'),input=dialog.querySelector('textarea'),form=dialog.querySelector('form');
 assert.ok(dialog.matches('.umma-connect.umma-connect-chat[open]'));
 assert.ok(dialog.querySelector('.connect-hero .connect-close svg'));
 assert.ok(dialog.querySelector('.connect-chat-wallpaper > .connect-thread'));
 assert.ok(form.matches('.connect-compose-compact'));
 assert.equal(dialog.querySelector('.chat-note').textContent,'','translation guidance stays in the chat menu');
 assert.match(dialog.querySelector('h2').textContent,/№7/);assert.equal(dialog.querySelectorAll('.chat-message').length,2);assert.equal(dialog.querySelector('.chat-message img'),null,'untrusted message is rendered as text, never HTML');
 assert.match(dialog.textContent,/Я у входа/);assert.match(dialog.querySelector('.chat-message details p').textContent,/<img/);assert.equal(dialog.querySelectorAll('.chat-message audio').length,2,'original voice and translated audio are both available');
 const playing=dialog.querySelector('.chat-message audio');
 d.dispatchEvent(new w.Event('visibilitychange'));await tick();assert.equal(dialog.querySelector('.chat-message audio'),playing,'polling retains player node');
 input.value='Тест';form.dispatchEvent(new w.Event('submit',{cancelable:true}));form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
 assert.equal(sent.filter(b=>b.action==='send').length,1,'double tap suppressed');assert.equal(input.value,'Тест','failed send preserves draft');
 form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();const textSends=sent.filter(b=>b.action==='send');assert.equal(textSends[0].requestKey,textSends[1].requestKey,'lost response reuses message key');assert.equal(input.value,'');
 const attach=dialog.querySelector('.connect-attach');
 attach.click();assert.equal(attach.getAttribute('aria-expanded'),'true');
 const fileInput=dialog.querySelector('[type=file][accept*="image/png"][accept*="video/mp4"]');
 assert.equal(fileInput.multiple,false,'the delivery transport accepts one attachment per message');Object.defineProperty(fileInput,'files',{configurable:true,value:[new w.File(['photo'],'photo.png',{type:'image/png'})]});fileInput.dispatchEvent(new w.Event('change'));
 form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();await tick();assert.equal(uploaded,true);assert.equal(sent.find(b=>b.action==='prepare').kind,'photo');
 const record=dialog.querySelector('.connect-mic');record.click();assert.ok(requestMicrophone,'mic requested only by record button');
 requestMicrophone({getTracks:()=>[{stop(){stops++;}}]});await tick();assert.equal(dialog.querySelector('.connect-record-panel').hidden,false);
 assert.equal(input.disabled,true);record.click();await tick();assert.ok(stops>0);assert.ok(dialog.querySelector('.connect-record-preview audio'),'recording is reviewed before sending');
 assert.equal(sent.filter(b=>b.action==='prepare'&&b.kind==='voice').length,0,'recording is not sent automatically');
 form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();await tick();assert.ok(sent.some(b=>b.action==='prepare'&&b.kind==='voice'));
 assert.equal(w.ummaNavigation.back(),true);assert.equal(w.ummaDeliveryChat.isOpen(),false);assert.equal(d.activeElement,opener);
 // Closing during microphone permission acquisition must release a late stream.
 w.ummaDeliveryChat.open(order,opener);await tick();d.querySelector('.connect-mic').click();w.ummaDeliveryChat.close();const before=stops;requestMicrophone({getTracks:()=>[{stop(){stops++;}}]});await tick();assert.equal(stops,before+1);
 // Free mode: truthful voice guidance, device TTS and provider disclosure.
 let spoken,cancelled=0;w.SpeechSynthesisUtterance=class{constructor(text){this.text=text;}};
 w.speechSynthesis={getVoices:()=>[{lang:'ru-RU'}],cancel(){cancelled++;},speak(value){spoken=value;}};
 const oldFetch=w.fetch;w.fetch=async(url,options)=>{const body=JSON.parse(options.body);if(body.action==='list'){const r=await oldFetch(url,options),data=await r.json();return {ok:true,json:async()=>({...data,translationProvider:'mymemory',voiceTranslationConfigured:false})};}return oldFetch(url,options);};
 w.ummaDeliveryChat.open(order,opener);await tick();
 assert.match(d.querySelector('.chat-translation-note').textContent,/микрофон на клавиатуре/);
 d.querySelector('[data-chat-speak]').click();assert.equal(spoken.text,'Я у входа.');assert.equal(spoken.lang,'ru-RU');
 assert.equal(d.querySelector('.chat-privacy').hidden,false);
 w.ummaDeliveryChat.close();assert.ok(cancelled>0);
 // Same-account denial is explained, while transient network failures can reconnect.
 w.fetch=async()=>({ok:false,json:async()=>({ok:false,code:'CHAT_SELF',error:'Клиент и курьер используют один Telegram-аккаунт. Нужны два разных аккаунта.'})});
 w.ummaDeliveryChat.open(order,opener);await tick();assert.match(d.querySelector('.chat-note').textContent,/два разных аккаунта/);assert.equal(d.querySelector('.chat-compose textarea').disabled,true);assert.equal(d.querySelector('[data-chat-refresh]').hidden,true);d.querySelector('[data-chat-close]').click();assert.equal(w.ummaDeliveryChat.isOpen(),false);
 let disconnected=true;w.fetch=async(...args)=>{if(disconnected){disconnected=false;throw Error('Нет соединения');}return oldFetch(...args);};
 w.ummaDeliveryChat.open(order,opener);await tick();assert.equal(d.querySelector('[data-chat-refresh]').hidden,false);d.querySelector('[data-chat-refresh]').click();await tick();assert.equal(d.querySelector('.chat-compose textarea').disabled,false);assert.equal(d.querySelector('[data-chat-refresh]').hidden,true);w.ummaDeliveryChat.close();
 w.fetch=oldFetch;canSend=true;
 w.ummaDeliveryChat.open(order,opener,'receipt-credential');await tick();
 deliveryPhotos=[{id:'pickup',kind:'pickup',createdAt:new Date(Date.parse(messages[0].createdAt)-1000).toISOString(),mediaUrl:'https://isolated-chat.invalid/pickup.jpg'}];
 d.dispatchEvent(new w.Event('visibilitychange'));await tick();
 const pickup=d.querySelector('[data-delivery-photo-kind="pickup"]');
 assert.equal(pickup,d.querySelector('.chat-messages').firstElementChild);
 assert.match(pickup.textContent,/Курьер забрал заказ/);
 const preview=pickup.querySelector('button');
 preview.click();assert.match(d.querySelector('.chat-photo-viewer img').src,/pickup\.jpg$/);
 assert.equal(w.ummaNavigation.back(),true);assert.equal(d.querySelector('.chat-photo-viewer'),null);assert.equal(d.activeElement,preview);
 deliveryPhotos.push({id:'handover',kind:'handover',createdAt:new Date(Date.parse(messages[1].createdAt)+1000).toISOString(),mediaUrl:'https://isolated-chat.invalid/handover.jpg'});
 checkedAt=new Date().toISOString();closesAt=new Date(Date.now()+60_000).toISOString();
 d.dispatchEvent(new w.Event('visibilitychange'));await tick();
 assert.equal(d.querySelector('.chat-compose').hidden,false);
 assert.match(d.querySelector('.chat-note').textContent,/Можно писать до/);
 canSend=false;archived=true;closesAt=checkedAt;
 d.dispatchEvent(new w.Event('visibilitychange'));await tick();
 assert.equal(d.querySelectorAll('.chat-delivery-photo').length,2);
 assert.equal(d.querySelector('[data-delivery-photo-kind="pickup"]'),pickup,'photo cards remain mounted during refresh');
 assert.match(d.querySelector('.chat-messages').lastElementChild.textContent,/Заказ доставлен/);
 assert.equal(d.querySelector('.chat-compose').hidden,true);
 assert.equal(d.querySelector('.chat-compose [type=submit]').disabled,true);assert.match(d.querySelector('.chat-note').textContent,/только чтение/);
 w.ummaDeliveryChat.close();assert.ok(reads>=3);
 w.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);
  if(body.action==='courierInbox')return {ok:true,json:async()=>({ok:true,threads:[
   {id:order,orderNumber:7,archived:true,lastMessage:{kind:'text',text:'Сохранённое сообщение',at:checkedAt},unread:1},
   {id:randomUUID(),orderNumber:393,archived:false,lastMessage:{kind:'text',text:'Подъезд 2',at:checkedAt},unread:2}
  ]})};
  return oldFetch(url,options);
 };
 opener.dataset.courierChatInbox='';opener.click();await tick();
 const inbox=d.querySelector('.delivery-inbox-dialog');
 const saved=inbox.querySelector('.delivery-saved-chats');
 const findOrder=value=>{
  const search=inbox.querySelector('input[type=search]');
  search.value=value;search.dispatchEvent(new w.Event('input'));
 };
 assert.equal(d.activeElement,inbox.querySelector('h2'));
 assert.match(saved.textContent,/Сохранённые.*Сохранённое сообщение/);
 assert.equal(saved.open,false);
 findOrder('№7');
 assert.equal(saved.open,true,'search reveals matches in the saved chats');
 assert.equal(inbox.querySelector('.delivery-inbox-content > .delivery-thread-list').children.length,0);
 findOrder('393');
 assert.equal(saved.hidden,true);
 assert.match(inbox.querySelector('.delivery-inbox-content > .delivery-thread-list').textContent,/№393.*Подъезд 2/);
 findOrder('555');
 assert.match(inbox.querySelector('.delivery-inbox-feedback').textContent,/не найдены/);
 findOrder('');
 assert.equal(saved.open,false,'clearing search restores the archive state');
 saved.open=true;
 saved.querySelector('button').click();await tick();
 assert.equal(d.querySelector('.chat-compose').hidden,true);
 w.ummaDeliveryChat.close();d.querySelector('.delivery-inbox-dialog header button').click();
 // A courier opening a long thread lands on its latest message after the first response.
 role='courier';canSend=true;archived=false;closesAt=undefined;checkedAt=undefined;
 w.fetch=oldFetch;
 w.ummaDeliveryChat.open(order,opener);
 const courierThread=measureThread(d.querySelector('.chat-messages'));
 await tick();
 assert.equal(courierThread.scrollTop,680);
 // Growing message media and a smaller viewport keep the last bubble visible.
 scrollSize=1200;viewportSize=250;resizeThread();
 assert.equal(courierThread.scrollTop,950);
 courierThread.scrollTop=160;courierThread.dispatchEvent(new w.Event('scroll'));
 scrollSize=1340;resizeThread();
 d.dispatchEvent(new w.Event('visibilitychange'));await tick();
 assert.equal(courierThread.scrollTop,160,'Refresh and resize preserve manual history scrolling');
 courierThread.scrollTop=1090;courierThread.dispatchEvent(new w.Event('scroll'));
 scrollSize=1400;resizeThread();
 assert.equal(courierThread.scrollTop,1150,'Returning to the bottom resumes following');
 w.ummaDeliveryChat.close();
 console.log('PASS chat UI: safe original/translation rendering, paired voice players, stable media on polling, no-send before explicit confirmation, photo upload, duplicate tap/lost-response replay, microphone consent and late-stream cleanup, native Back/focus, closed-order read-only composer');
}finally{w.ummaDeliveryChat?.close();w.close();}
