(() => {
 'use strict';
 const apiRoot='https://zwzojugspldexyyljwpr.supabase.co/functions/v1/';
 const tokenKey='umma-cafe-assortment-client';
 const copy=window.ummaAssortmentCopy;
 const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const descriptions={
  ASSORTMENT_UNAVAILABLE:'unavailable',ASSORTMENT_CONFLICT:'conflict',
  ASSORTMENT_UNPRICED:'unpriced',ASSORTMENT_PRICE_CHANGED:'conflict',ASSORTMENT_BATCH_REQUIRED:'unpriced',
 };
 const credentials=(create=false)=>{
  const initData=window.Telegram?.WebApp?.initData;
  if(initData)return {initData};
  let guestToken;
  try{guestToken=localStorage.getItem(tokenKey);}catch(error){if(create)throw error;return {};}
  if(!guestToken&&create){
   guestToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,'0')).join('');
   localStorage.setItem(tokenKey,guestToken);
  }
  return guestToken?{guestToken}:{};
 };
 const send=async (endpoint,body)=>{
  const response=await fetch(apiRoot+endpoint,{method:'POST',headers:{'content-type':'application/json'},
   body:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(18000)});
  const result=await response.json();
  if(!response.ok||!result.ok)throw Error(result.code||'ASSORTMENT_ERROR');
  return result;
 };
 const vnLocal=value=>new Date(Number(value)+7*3600000).toISOString().slice(0,16);
 const bell=active=>'<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+
  '<path d="M17 10a5 5 0 0 0-10 0c0 5-2 5-2 7h14c0-2-2-2-2-7Zm-7 10a2 2 0 0 0 4 0"'+
  (active?' fill="currentColor"':'')+'/>'+
  '<path d="M4.5 4.5A8.5 8.5 0 0 0 2.5 9m17-4.5a8.5 8.5 0 0 1 2 4.5"/></svg>';
 function mount(options){
  const {root,button,announceReady=true,hideWaitHistory=false}=options;
  const {language,locale,location,findProduct,openProduct,render,checkout}=options;
  const t=key=>copy.text(key,language());
  const waitContent=active=>bell(active)+'<span>'+esc(t(active?'waiting':'wait'))+'</span>';
  const name=p=>p?.['name_'+language()]||p?.name_en||p?.name_ru||'';
  const localTime=value=>new Intl.DateTimeFormat(locale(),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(value));
  const money=value=>new Intl.NumberFormat(locale(),{style:'currency',currency:'VND'}).format(value);
  const state={waits:[],requests:[],unread:0};
  const waiting=id=>state.waits.some(wait=>wait.productId===id&&!wait.notifiedAt);
  const errors=error=>t(descriptions[error.message]||'error');
  const api=(action,details={},create=false)=>send('cafe-assortment',{action,locationId:location(),details,...credentials(create)});
  const dialog=document.createElement('dialog');
  dialog.className='cafe-assortment-dialog';
  dialog.setAttribute('aria-label',t('updates'));
  const accessibility=document.createElement('p');
  accessibility.className='cafe-assortment-announcement';
  accessibility.setAttribute('role','status');
  root.before(accessibility);
  document.body.append(dialog);
  let busy=false,lastLocation,loaded=false,dialogMode='',refreshing;
  let requestDraftId='';
  const requestReady=p=>p?.assortment?.kind==='request_only'||p?.assortment?.kind==='special';
  const actions=(product,orderable)=>{
   const a=product?.assortment;
   if(!a||!requestReady(product)||orderable)return '';
   const id=esc(product.id);
   const subscribed=waiting(product.id);
   const status=a.allowWait&&a.kind==='special'?'demand':a.kind==='request_only'?'special':'unavailable';
   const votes=Number(a.waitingCount),target=Number(a.waitingTarget);
   const showVotes=a.kind==='special'&&a.allowWait&&Number.isFinite(votes)&&target>0;
   const progressLabels={ru:['Уже хотят попробовать','Набрали желающих'],en:['Interested','Goal reached'],vi:['Người muốn thử','Đã đủ người'],ko:['참여 인원','목표 달성'],zh:['已报名','已达目标'],de:['Interessierte','Ziel erreicht'],fr:['Personnes intéressées','Objectif atteint'],th:['ผู้สนใจ','ครบจำนวนแล้ว'],ms:['Berminat','Sasaran dicapai'],id:['Berminat','Target tercapai'],ar:['المهتمون','اكتمل العدد'],pt:['Interessados','Meta atingida']};
   const labels=progressLabels[language()]||progressLabels.en;
   const formatCount=new Intl.NumberFormat(locale());
   const progress=showVotes?
    '<div class="cafe-assortment-progress"><div class="cafe-assortment-progress-header">'+
    '<strong>'+esc(votes>=target?labels[1]:labels[0])+'</strong>'+
    '<bdi class="cafe-assortment-count">'+esc(formatCount.format(votes))+' / '+esc(formatCount.format(target))+'</bdi></div>'+
    '<progress max="'+target+'" value="'+Math.max(0,Math.min(votes,target))+'" aria-label="'+esc(labels[0])+'"></progress></div>':'';
   const label='<small>'+esc(t(status))+'</small>';
   const wait=a.allowWait?'<button type="button" class="plain-btn" data-assortment-wait="'+id+'" aria-pressed="'+subscribed+'"'+
    (subscribed?' title="'+esc(t('stop'))+'"':'')+'>'+waitContent(subscribed)+'</button>':'';
   const request=a.allowRequest?'<button type="button" class="plain-btn" data-assortment-request="'+id+'">'+esc(t('request'))+'</button>':'';
   return showVotes?
    '<div class="cafe-assortment-actions cafe-assortment-demand">'+progress+
    '<div class="cafe-assortment-demand-footer">'+label+wait+request+'</div></div>':
    '<div class="cafe-assortment-actions">'+label+wait+request+'</div>';
  };
  const visibleRequests=()=>hideWaitHistory?state.requests.filter(r=>['pending','proposed','confirmed','awaiting_payment'].includes(r.state)):state.requests;
  const updateButton=()=>{
   if(hideWaitHistory){button.hidden=!visibleRequests().length;button.textContent=t('requestsCount');return;}
   button.textContent=t('updates');
   const count=state.unread+state.waits.filter(w=>w.notifiedAt&&!w.readAt).length;
   if(count)button.append(' ('+count+')');
   const next=announceReady&&state.waits.find(w=>w.notifiedAt&&!w.readAt);
   if(next)accessibility.textContent=name(next.product)+' · '+t('readyMessage');
  };
  const update=async()=>{
   if(!location()||refreshing)return refreshing;
   let actor;
   try{actor=credentials();}catch{return;}
   if(!actor.initData&&!actor.guestToken)return;
   const loc=location();
   refreshing=(async()=>{
    const next=await api('customerList');
    if(location()!==loc)return;
    const changed=JSON.stringify(state.waits)!==JSON.stringify(next.waits);
    Object.assign(state,next);
    if(changed)render();
    updateButton();
    if(dialog.open&&dialogMode==='updates')updates();
   })().finally(()=>{refreshing=null;});
   return refreshing;
  };
  const printButton=(id,key)=>'<button type="button" class="plain-btn" data-assortment-close="'+id+'">'+esc(t(key))+'</button>';
  function show(content,mode){
   dialogMode=mode;
   dialog.setAttribute('aria-label',t(mode==='request'?'request':hideWaitHistory?'requestsCount':'updates'));
   dialog.innerHTML=content+'<p role="status" data-assortment-status></p>'+printButton('close','close');
   if(!dialog.open)dialog.showModal();
  }
  function selectedDish(id){
   const product=findProduct(id);
   if(product)openProduct(product);
   else accessibility.textContent=t('unavailable');
  }
  function requestForm(product){
   if(!product?.assortment?.allowRequest)return;
   requestDraftId=crypto.randomUUID();
   const min=product.assortment.minPortions||1;
   const time=vnLocal(Date.now()+Math.max(1,product.assortment.leadMinutes||0)*60000);
   show('<h2>'+esc(t('request'))+'</h2><p>'+esc(name(product))+'</p><form data-assortment-form="'+esc(product.id)+'">'+
    '<label>'+esc(t('quantity'))+'<input type="number" name="quantity" min="'+min+'" max="20" value="'+min+'" required></label>'+
    '<label>'+esc(t('date'))+'<input type="datetime-local" name="time" min="'+time+'" required></label>'+
    '<label>'+esc(t('method'))+'<select name="fulfillment">'+['dine_in','pickup','delivery'].map(mode=>'<option value="'+mode+'">'+esc(t(mode))+'</option>').join('')+'</select></label>'+
    '<label>'+esc(t('comment'))+'<textarea name="comment" maxlength="500"></textarea></label>'+
    '<button class="plain-btn" type="submit">'+esc(t('send'))+'</button></form>','request');
  }
  function updates(){
   const alerts=(hideWaitHistory?[]:state.waits).map(w=>'<li><button class="plain-btn" type="button" data-assortment-open="'+esc(w.productId)+'">'+esc(name(w.product))+'</button> '+
    (w.notifiedAt?'<p>'+esc(t('readyMessage'))+'</p>':'<small>'+esc(t('waiting'))+'</small> <button class="plain-btn" type="button" data-assortment-wait="'+esc(w.productId)+'">'+esc(t('stop'))+'</button>')+'</li>');
   const requests=visibleRequests().map(r=>{
    const action=(key,label)=>'<button class="plain-btn" type="button" data-assortment-decision="'+key+'" data-request="'+esc(r.id)+'">'+esc(t(label))+'</button>';
    const resume=['confirmed','awaiting_payment'].includes(r.state)&&checkout;
    const quote=r.offer_amount_vnd&&(r.fulfillment==='delivery'&&r.offer_amount_vnd<100000?r.offer_amount_vnd+30000:r.offer_amount_vnd);
    return '<li><strong>'+esc(name(r.product))+'</strong><p>'+esc(t(r.state))+' · '+esc(r.quantity)+' · '+esc(localTime(r.offered_at||r.requested_at))+' · '+esc(t(r.fulfillment))+'</p>'+
     (quote?'<p>'+esc(t('price'))+' '+esc(money(quote))+'</p>':'')+
     (r.decision_note?'<p dir="auto">'+esc(r.decision_note)+'</p>':'')+
     (r.state==='proposed'?action('acceptOffer','accept'):'')+
     (resume?action('checkout','pay'):'')+
     (['pending','proposed','confirmed'].includes(r.state)?action('cancelRequest','cancel'):'')+'</li>';
   });
   if(hideWaitHistory&&!requests.length){if(dialog.open&&dialogMode==='updates')dialog.close();return;}
   show('<h2>'+esc(t(hideWaitHistory?'requestsCount':'updates'))+'</h2>'+(alerts.length||requests.length?'<ul>'+[...alerts,...requests].join('')+'</ul>':'<p>'+esc(t('empty'))+'</p>'),'updates');
  }
  async function enablePush(){
   if(!('Notification'in window)||!navigator.serviceWorker)return;
   const permission=Notification.permission==='default'?await Notification.requestPermission():Notification.permission;
   if(permission!=='granted')return;
   const config=await send('cafe-push',{action:'config'});
   const worker=await navigator.serviceWorker.getRegistration();
   if(!config.publicKey||!worker?.active)return;
   const bytes=Uint8Array.from(atob(config.publicKey.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(config.publicKey.length/4)*4,'=')),c=>c.charCodeAt(0));
   const subscription=await worker.pushManager.getSubscription()||await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:bytes});
   await send('cafe-push',{action:'assortmentSubscribe',subscription:subscription.toJSON(),language:language(),...credentials()});
  }
  function notify(text){
   const slot=dialog.open?dialog.querySelector('[data-assortment-status]'):accessibility;
   if(slot)slot.textContent=text;
  }
  async function run(work,target){
   if(busy)return;
   busy=true;
   if(target)target.disabled=true;
   try{await work();}catch(error){notify(errors(error));}
   finally{busy=false;if(target?.isConnected)target.disabled=false;}
  }
  const onClick=event=>{
   const item=event.target.closest('[data-assortment-wait],[data-assortment-request],[data-assortment-decision],[data-assortment-close],[data-assortment-open]');
   if(!item)return;
   if(item.dataset.assortmentClose){dialog.close();return;}
   if(item.dataset.assortmentOpen){dialog.close();selectedDish(item.dataset.assortmentOpen);return;}
   if(item.dataset.assortmentRequest){requestForm(findProduct(item.dataset.assortmentRequest));return;}
   if(item.dataset.assortmentWait){
    const productId=item.dataset.assortmentWait;
    void run(async()=>{
     const unsubscribe=waiting(productId);
     const details={productId};
     if(!unsubscribe&&!window.Telegram?.WebApp?.initData){
      let voterName='',prefill='';
      try{voterName=localStorage.getItem('umma-assortment-voter-name')?.trim()||'';prefill=localStorage.getItem('umma-menu-profile-name')?.trim()||'';}catch{}
      if(!voterName){
       const labels={ru:'Введите ваше имя. Его увидит владелец кафе в списке голосующих.',en:'Enter your name. The cafe owner will see it in the voter list.',vi:'Nhập tên của bạn. Chủ quán sẽ thấy tên trong danh sách bình chọn.'};
       const entered=window.prompt(labels[language()]||labels.en,prefill);
       if(entered===null)return;
       voterName=entered.trim().slice(0,80);
       if(!voterName)return;
       try{localStorage.setItem('umma-assortment-voter-name',voterName);}catch{}
      }
      details.voterName=voterName.slice(0,80);
     }
     const operation=api(unsubscribe?'unwait':'wait',details,true);
     if(!unsubscribe)void enablePush().catch(()=>{});
     await operation;
     await update();
     if(item.closest('dialog')&&dialogMode!=='updates'){
      item.setAttribute('aria-pressed',String(!unsubscribe));
      item.innerHTML=waitContent(!unsubscribe);
      if(unsubscribe)item.removeAttribute('title');
      else item.title=t('stop');
     }
    },item);
    return;
   }
   const request=state.requests.find(row=>row.id===item.dataset.request);
   if(!request)return;
   if(item.dataset.assortmentDecision==='checkout'){dialog.close();checkout(request);return;}
   void run(async()=>{
    await api(item.dataset.assortmentDecision,{requestId:request.id,revision:request.revision});
    await update();
   },item);
  };
  document.addEventListener('click',onClick);
  dialog.addEventListener('submit',event=>{
   event.preventDefault();
   const form=event.target;
   if(!form.dataset.assortmentForm)return;
   const values=new FormData(form);
   void run(async()=>{
    const operation=api('request',{requestId:requestDraftId,productId:form.dataset.assortmentForm,
     quantity:Number(values.get('quantity')),requestedAt:values.get('time')+':00+07:00',
     fulfillment:values.get('fulfillment'),comment:values.get('comment')},true);
    void enablePush().catch(()=>{});
    await operation; dialog.close(); await update();notify(t('queued'));
   },event.submitter);
  });
  button.onclick=()=>{
   updates();
   void (async()=>{
    await update();
    if(state.unread||state.waits.some(wait=>wait.notifiedAt&&!wait.readAt)){
     await api('readUpdates');await update();
    }
   })().catch(error=>notify(errors(error)));
  };
  let claiming=false;
  const enable=()=>{
   if(!location())return;
   if(lastLocation!==location()){
    lastLocation=location();Object.assign(state,{waits:[],requests:[],unread:0});loaded=false;
   }
   if(!hideWaitHistory)button.hidden=false;updateButton();
   if(!loaded){loaded=true;void update().catch(()=>{});}
   const claim=new URLSearchParams(window.location.hash.slice(1));
   const token=claim.get('claim');
   if(!claiming&&/^[a-f0-9]{64}$/.test(token||'')&&uuid.test(claim.get('request')||'')&&claim.get('location')===location()){
    claiming=true;
    void (async()=>{
     try{
      await send('cafe-assortment',{action:'claim',locationId:location(),claimToken:token,
       details:{requestId:claim.get('request')},...credentials(true)});
      history.replaceState(history.state,'',window.location.pathname+window.location.search);
      await update();updates();
     }catch(error){notify(errors(error));}
     finally{claiming=false;}
    })();
   }
   const params=new URLSearchParams(window.location.search);
   const dish=params.get('dish');
   if(params.has('assortment')||uuid.test(dish||'')){
    params.delete('assortment');params.delete('dish');
    const query=params.toString();
    try{history.replaceState(history.state,'',window.location.pathname+(query?'?'+query:'')+window.location.hash);}catch{}
    if(dish&&uuid.test(dish))selectedDish(dish);
    else if(!hideWaitHistory||visibleRequests().length)button.click();
   }
  };
  setInterval(()=>{if(loaded&&!document.hidden&&!busy)void update().catch(()=>{});},15000);
  navigator.serviceWorker?.addEventListener?.('message',event=>{
   if(event.data?.type==='UMMA_ASSORTMENT_PUSH'&&loaded)void update().catch(()=>{});
  });
  for(const event of ['umma:languagechange','umma-menu:languagechange'])
   window.addEventListener(event,()=>{updateButton();if(dialog.open&&dialogMode==='updates')updates();});
  return {actions,enable,errors,credentials};
 }
 window.ummaAssortmentCustomer={mount,credentials,send};
})();
