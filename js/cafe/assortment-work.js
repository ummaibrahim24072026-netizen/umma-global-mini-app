(() => {
 'use strict';
 const copy=window.ummaAssortmentCopy;
 const send=window.ummaAssortmentCustomer.send;
 const $=id=>document.getElementById(id);
 const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const lang=()=>window.ummaI18n?.language||document.documentElement.lang||'ru';
 const t=key=>copy.text(key,lang());
 const name=p=>p['name_'+lang()]||p.name_en||p.name_ru;
 const formatTime=value=>new Intl.DateTimeFormat(lang(),{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Ho_Chi_Minh'}).format(new Date(value));
 const timeLocal=value=>new Date(Date.parse(value)+7*3600000).toISOString().slice(0,16);
 const location=()=>tab==='overview'?$('webOverviewLocation')?.value:tab==='portions'?$('readyStockLocation')?.value:$('posLocation')?.value||$('readyStockLocation')?.value;
 const endpoint=(action,details={},meta={})=>send('cafe-assortment',{
  action,details,locationId:location(),...meta,initData:window.ummaStaffAuth.credential(),
 });
 const dialog=document.createElement('dialog');
 dialog.className='cafe-assortment-dialog';
 document.body.append(dialog);
 let tab='',data=null,locationLoaded='',busy=false,loading=false,allowed=false,view='products',focusProduct;
 const counterActive=()=>tab==='pos'||$('counterStockDialog')?.open===true;
 let knownPending=new Set();
 let demandError=false,demandRetry=false;
 const overview=$('webOverview');
 const demandOpen=document.createElement('button');
 demandOpen.type='button';
 demandOpen.className='work-customer-demand-open';
 demandOpen.hidden=true;
 demandOpen.setAttribute('aria-haspopup','dialog');
 demandOpen.setAttribute('aria-controls','webCustomerDemand');
 const demand=document.createElement('dialog');
 demand.id='webCustomerDemand';
 demand.className='cafe-assortment-dialog work-customer-demand';
 demand.setAttribute('aria-labelledby','webCustomerDemandTitle');
 demand.innerHTML='<header class="work-customer-demand-heading"><h2 id="webCustomerDemandTitle"></h2><div class="work-customer-demand-actions"><button type="button" id="webCustomerDemandRefresh"></button><button type="button" id="webCustomerDemandClose" autofocus></button></div></header><p id="webCustomerDemandStatus" class="work-sales-muted" role="status"></p><div id="webCustomerDemandRows"></div><details id="webCustomerDemandZero" hidden><summary></summary><div></div></details>';
 if(overview)document.body.append(demand);
 const demandTitle={ru:'Голоса клиентов',en:'Customer votes',vi:'Bình chọn của khách hàng'};
 const demandCopy={
  ru:['Спрос клиентов','Загружаем голоса…','Не удалось обновить голоса. Нажмите «Обновить».','Голосов пока нет','Цель достигнута','До цели осталось','Без голосов','Голоса показывают интерес, а не оплаченные заказы.'],
  en:['Customer demand','Loading votes…','Could not refresh votes. Please retry.','No votes yet','Goal reached','Votes remaining','No votes','Votes indicate interest, not paid orders.'],
  vi:['Nhu cầu khách hàng','Đang tải lượt bình chọn…','Không thể cập nhật lượt bình chọn. Vui lòng thử lại.','Chưa có lượt bình chọn','Đã đạt mục tiêu','Số lượt còn thiếu','Chưa có lượt bình chọn','Lượt bình chọn thể hiện sự quan tâm, không phải đơn đã thanh toán.']
 };
 const voterLabels={
  ru:['Кто проголосовал','Имя не указано','Имя указано клиентом','Не удалось загрузить список.','Список пуст'],
  en:['View voters','Name not provided','Self-reported name','Could not load voters.','No voters'],
  vi:['Xem người bình chọn','Chưa cung cấp tên','Tên do khách cung cấp','Không thể tải danh sách.','Chưa có người bình chọn']
 };
 const voterText=()=>voterLabels[lang()]||voterLabels.en;
 function voterRows(waits){
  const labels=voterText();
  return waits.length?'<ol>'+waits.map(v=>'<li><strong>'+esc(v.voterName||labels[1])+'</strong> · '+esc(formatTime(v.createdAt))+(v.identifiedBy==='self_reported'?' <small>('+esc(labels[2])+')</small>':'')+'</li>').join('')+'</ol>':'<p>'+esc(labels[4])+'</p>';
 }
 function demandRows(products,labels){
  return products.map(p=>{
   const votes=Number(p.waitingCount),target=Number(p.waitingTarget);
   const fmt=new Intl.NumberFormat(lang());
   return '<div style="padding:.65rem 0;border-block-end:1px solid var(--umma-brand-line,#c5dcde)"><div style="display:flex;justify-content:space-between;align-items:baseline;gap:.75rem"><strong>'+esc(name(p))+'</strong><bdi style="white-space:nowrap">'+esc(fmt.format(votes))+' / '+esc(fmt.format(target))+'</bdi></div><progress style="width:100%;height:.65rem;accent-color:#00B8C8" max="'+target+'" value="'+Math.min(votes,target)+'" aria-label="'+esc(name(p))+'"></progress><small class="work-sales-muted">'+esc(votes>=target?labels[4]:labels[5]+' '+fmt.format(target-votes))+'</small>'+
    (votes>0&&data.canViewVoters?'<button type="button" data-demand-voters="'+esc(p.id)+'" style="margin-block-start:.4rem;display:block">'+esc(voterText()[0])+' ('+esc(fmt.format(votes))+')</button>':'')+'</div>';
  }).join('');
 }
 function renderDemand(){
  if(!overview)return;
  const current=location();
  const valid=allowed&&tab==='overview'&&!!current;
  demandOpen.hidden=!valid;
  demandOpen.textContent=demandTitle[lang()]||demandTitle.en;
  if(!valid&&demand.open)demand.close();
  $('webCustomerDemandTitle').textContent=demandOpen.textContent;
  $('webCustomerDemandRefresh').textContent=t('refresh');
  $('webCustomerDemandClose').textContent=t('close');
  if(!demand.open)return;
  const labels=demandCopy[lang()]||demandCopy.en;
  $('webCustomerDemandRefresh').disabled=loading;
  const status=$('webCustomerDemandStatus'),rows=$('webCustomerDemandRows'),zero=$('webCustomerDemandZero');
  const fresh=data&&locationLoaded===current;
  if(!fresh||demandError){
   status.textContent=demandError?labels[2]:labels[1];
   rows.innerHTML='';zero.hidden=true;zero.querySelector('div').innerHTML='';
   return;
  }
  const products=data.products.filter(p=>p.kind==='special'&&p.allowWait&&!p.hidden&&p.waitingCount!=null&&Number.isFinite(Number(p.waitingCount))&&Number(p.waitingCount)>=0&&Number.isFinite(Number(p.waitingTarget))&&Number(p.waitingTarget)>0)
   .sort((a,b)=>Number(b.waitingCount)-Number(a.waitingCount)||String(name(a)).localeCompare(String(name(b)),lang()));
  const active=products.filter(p=>Number(p.waitingCount)>0),empty=products.filter(p=>Number(p.waitingCount)===0);
  status.textContent=active.length?labels[7]:labels[3]+'. '+labels[7];
  rows.innerHTML=demandRows(active,labels);
  zero.hidden=!empty.length;
  zero.querySelector('summary').textContent=labels[6]+' ('+empty.length+')';
  zero.querySelector('div').innerHTML=demandRows(empty,labels);
 }
 demand.addEventListener('click',async event=>{
  const control=event.target.closest('[data-demand-voters]');
  if(!control||!demand.open||!data?.canViewVoters)return;
  const id=control.dataset.demandVoters, product=data.products.find(p=>p.id===id), current=location();
  if(!product)return;
  const labels=voterText();
  dialog.setAttribute('aria-label',name(product)+' · '+labels[0]);
  dialog.innerHTML='<h2>'+esc(name(product))+' · '+esc(labels[0])+'</h2><div data-demand-voter-list role="status">'+esc((demandCopy[lang()]||demandCopy.en)[1])+'</div>'+button('close','close');
  if(!dialog.open)dialog.showModal();
  const slot=dialog.querySelector('[data-demand-voter-list]');
  try{
   const {waits}=await endpoint('activeWaits',{productId:id});
   if(slot.isConnected&&dialog.open&&current===location())slot.innerHTML=voterRows(waits);
  }catch{if(slot.isConnected&&dialog.open&&current===location())slot.textContent=labels[3];}
 });
 demandOpen.addEventListener('click',()=>{
  if(demandOpen.hidden||demand.open)return;
  demand.showModal();
  renderDemand();
  void load(false);
 });
 $('webCustomerDemandClose')?.addEventListener('click',()=>demand.close());
 $('webCustomerDemandRefresh')?.addEventListener('click',()=>void load(false));
 $('webOverviewRefresh')?.addEventListener('click',()=>{if(tab==='overview')void load(false);});
 let intakeDraft;
 const buttons=[$('manageCafeAssortment'),$('manageCafeRequests')].filter(Boolean);
 const rowWait=id=>data?.products.find(p=>p.id===id)?.waiting||0;
 function updateButton(){
  const count=data?.requests.filter(r=>r.state==='pending').length||0;
  for(const button of buttons){
   const label=button.id==='manageCafeAssortment'?t('settings'):({ru:'Заявки клиентов',en:'Customer requests',vi:'Yêu cầu khách hàng'}[lang()]||t('requestsCount'));
   button.textContent=label+(count?' ('+count+')':'');
   button.hidden=counterActive()||!allowed||!data;
  }
  renderDemand();
  document.querySelectorAll('[data-assortment-wait-count]').forEach(node=>{
   const count=counterActive()?0:rowWait(node.dataset.assortmentWaitCount);
   node.hidden=!count;
   node.textContent=count?t('waitingCount')+' '+count:'';
  });
 }
 async function load(render=true){
  const current=location();
  if(counterActive()||!allowed||!current)return;
  if(loading){if(tab==='overview'&&locationLoaded!==current)demandRetry=true;return;}
  loading=true;renderDemand();
  try{
   const next=await endpoint('staffList');
   if(counterActive()||location()!==current)return;
   const pending=next.requests.filter(r=>r.state==='pending');
   if(locationLoaded===current&&pending.some(r=>!knownPending.has(r.id))){
    const status=$('assortmentWorkStatus');
    if(status)status.textContent=t('requestsCount')+' · '+pending.length;
   }
   knownPending=new Set(pending.map(r=>r.id));
   data=next;locationLoaded=current;demandError=false;updateButton();
   if(render&&dialog.open&&!dialog.querySelector('[data-demand-voter-list]'))show();
  }catch(error){
   if(location()===current){demandError=true;renderDemand();}
   if(dialog.open)setNotice(error);
  }finally{loading=false;renderDemand();if(demandRetry){demandRetry=false;void load(false);}}
 }
 function button(action,label,id){
  return '<button type="button" data-work-assortment="'+action+'"'+(id?' data-id="'+esc(id)+'"':'')+'>'+esc(t(label))+'</button>';
 }
 function configuration(product){
  if(!data.canConfigure)return '';
  const checkbox=(field,label)=>'<label><input type="checkbox" name="'+field+'" '+(product[field]?'checked':'')+'>'+esc(t(label))+'</label>';
  const number=(field,label,min,max)=>'<label>'+esc(t(label))+'<input name="'+field+'" type="number" min="'+min+'" max="'+max+'" value="'+esc(product[field]??'')+'"></label>';
  const kinds=[['permanent','permanent'],['special','occasional'],['request_only','special']];
  return '<form data-work-assortment-settings="'+esc(product.id)+'"><label>'+esc(t('settings'))+'<select name="kind">'+
   kinds.map(([kind,label])=>'<option value="'+kind+'" '+(product.kind===kind?'selected':'')+'>'+esc(t(label))+'</option>').join('')+'</select></label>'+
   checkbox('allowWait','allowWait')+checkbox('allowRequest','allowRequest')+
   number('minPortions','minimum',1,20)+number('leadMinutes','lead',0,43200)+
   '<button type="submit">'+esc(t('save'))+'</button></form>';
 }
 function productRow(p){
  const briefs=p.hidden?t('hiddenFromMenu'):p.selling?t('selling'):t('paused');
  return '<details '+(focusProduct===p.id?'open':'')+'><summary><strong>'+esc(name(p))+'</strong> · '+esc(briefs)+
   (p.waiting?' · '+esc(t('waitingCount'))+' '+p.waiting:'')+'</summary>'+
   '<p>'+esc(t('requestsCount'))+' '+p.activeRequests+' · '+esc(t('quantity'))+' '+p.requestedPortions+
   ' · '+esc(t('notified'))+' '+p.notified+' · '+esc(t('converted'))+' '+p.converted+'</p>'+
   (data.canConfigure?button('visibility',p.hidden?'showInMenu':'hide',p.id)+' ':'')+
   (!p.hidden&&p.kind!=='request_only'?button('sale',p.selling?'pause':'resume',p.id):'')+
   (p.waiting?button('waits','waitingCount',p.id)+'<div data-work-waits="'+esc(p.id)+'"></div>':'')+
   configuration(p)+'</details>';
 }
 function requestRow(r){
  const note=r.decision_note||r.comment;
  const price=r.offer_amount_vnd?new Intl.NumberFormat(lang(),{style:'currency',currency:'VND'}).format(r.offer_amount_vnd):'';
  const review=data.canDecide&&['pending','proposed'].includes(r.state);
  return '<li><strong>'+esc(name(r.product))+'</strong><p>'+esc(t(r.state))+' · '+esc(r.quantity)+' · '+
   esc(t(r.fulfillment))+' · '+esc(formatTime(r.offered_at||r.requested_at))+(price?' · '+esc(price):'')+'</p>'+
   (note?'<p dir="auto">'+esc(note)+'</p>':'')+
   (review?'<form data-work-assortment-request="'+esc(r.id)+'"><label>'+esc(t('date'))+
    '<input type="datetime-local" name="offeredAt" value="'+esc(timeLocal(r.offered_at||r.requested_at))+'"></label>'+
    '<label>'+esc(t('reason'))+'<textarea name="reason" maxlength="500"></textarea></label>'+
    '<div><button name="action" value="confirmRequest">'+esc(t('confirm'))+'</button><button name="action" value="proposeRequest">'+
    esc(t('propose'))+'</button><button name="action" value="rejectRequest">'+esc(t('reject'))+'</button></div></form>':'')+'</li>';
 }
 function intake(){
  const products=data.products.filter(p=>p.allowRequest&&!p.hidden);
  if(!products.length)return;
  intakeDraft={id:crypto.randomUUID(),token:Array.from(crypto.getRandomValues(new Uint8Array(32)),v=>v.toString(16).padStart(2,'0')).join('')};
  dialog.innerHTML='<h2>'+esc(t('intake'))+'</h2><form data-work-assortment-intake>'+
   '<select name="productId" aria-label="'+esc(t('settings'))+'">'+products.map(p=>'<option value="'+esc(p.id)+'">'+esc(name(p))+'</option>').join('')+'</select>'+
   '<label>'+esc(t('quantity'))+'<input type="number" name="quantity" min="1" max="20" value="1" required></label>'+
   '<label>'+esc(t('date'))+'<input type="datetime-local" name="time" required></label>'+
   '<label>'+esc(t('method'))+'<select name="fulfillment">'+['dine_in','pickup','delivery'].map(mode=>'<option value="'+mode+'">'+esc(t(mode))+'</option>').join('')+'</select></label>'+
   '<label>'+esc(t('comment'))+'<textarea name="comment" maxlength="500"></textarea></label>'+
   '<button type="submit">'+esc(t('send'))+'</button></form><div data-counter-claim></div><p role="status"></p>'+button('close','close');
 }
 function show(){
  if(!data)return;
  const products=[...data.products].sort((a,b)=>b.waiting-a.waiting||b.requestedPortions-a.requestedPortions);
  dialog.setAttribute('aria-label',t('settings'));
  dialog.innerHTML='<h2>'+esc(t(view==='products'?'settings':'requestsCount'))+'</h2>'+
   button('products','settings')+' '+button('requests','requestsCount')+' '+button('refresh','refresh')+
   (view==='requests'&&data.canIntake&&data.products.some(p=>p.allowRequest&&!p.hidden)?' '+button('intake','intake'):'')+
   (view==='products'?'<div>'+products.map(productRow).join('')+'</div>':'<ul>'+data.requests.map(requestRow).join('')+'</ul>')+
   '<p role="status"></p>'+button('close','close');
  if(!dialog.open)dialog.showModal();
 }
 function setNotice(error){
  const key={ASSORTMENT_ACCESS:'unavailable',ASSORTMENT_CONFLICT:'conflict',ASSORTMENT_UNPRICED:'unpriced',
   ASSORTMENT_UNAVAILABLE:'unavailable'}[error.message]||'error';
  const node=dialog.querySelector('[role=status]');
  if(node)node.textContent=t(key);
 }
 async function update(work,target){
  if(busy)return;
  busy=true;
  if(target)target.disabled=true;
  try{await work();}
  catch(error){setNotice(error);}
  finally{busy=false;if(target?.isConnected)target.disabled=false;}
 }
 const choose=viewName=>{if(counterActive())return;view=viewName;show();void load();};
 dialog.onclick=event=>{
  const control=event.target.closest('[data-work-assortment]');
  if(!control)return;
  const action=control.dataset.workAssortment, id=control.dataset.id;
  if(action==='close'){dialog.close();return;}
  if(['products','requests'].includes(action)){choose(action);return;}
  if(action==='intake'){intake();return;}
  if(action==='refresh'){void load();return;}
  const product=data.products.find(p=>p.id===id);
  if(!product)return;
  focusProduct=id;
  if(action==='visibility'&&data.canConfigure)void update(async()=>{
   await endpoint('configure',{productId:id,revision:product.revision,kind:product.kind,hidden:!product.hidden,
    allowWait:product.allowWait,allowRequest:product.allowRequest,minPortions:product.minPortions,leadMinutes:product.leadMinutes});
   document.dispatchEvent(new Event('umma:stock-changed'));
   await load();
   dialog.querySelector('[data-work-assortment="visibility"][data-id="'+CSS.escape(id)+'"]')?.focus();
  },control);
  if(action==='sale')void update(async()=>{
   await endpoint('setSale',{productId:id,revision:product.revision,selling:!product.selling});
   document.dispatchEvent(new Event('umma:stock-changed'));
   await load();
  },control);
  if(action==='waits')void update(async()=>{
   const {waits}=await endpoint('activeWaits',{productId:id});
   const list=dialog.querySelector('[data-work-waits="'+CSS.escape(id)+'"]');
   if(list)list.innerHTML=data.canViewVoters?voterRows(waits):'<ol>'+waits.map(wait=>'<li>'+esc(formatTime(wait.createdAt))+'</li>').join('')+'</ol>';
  },control);
 };
 dialog.onsubmit=event=>{
  event.preventDefault();
  const form=event.target, values=new FormData(form);
  if(form.hasAttribute('data-work-assortment-intake')){
   const draft=intakeDraft;
   void update(async()=>{
    await endpoint('counterIntake',{requestId:draft.id,productId:values.get('productId'),
     quantity:Number(values.get('quantity')),requestedAt:values.get('time')+':00+07:00',
     fulfillment:values.get('fulfillment'),comment:values.get('comment')},{claimToken:draft.token});
    const url=new URL('menu/',window.location.href);
    url.hash=new URLSearchParams({claim:draft.token,request:draft.id,location:location()}).toString();
    form.hidden=true;
    const container=dialog.querySelector('[data-counter-claim]');
    const link=document.createElement('input');
    link.readOnly=true;link.value=url.href;link.setAttribute('aria-label',t('link'));
    link.onclick=()=>link.select();
    container.append(link);
    if(typeof window.qrcode==='function'){
     const qr=window.qrcode(0,'M');qr.addData(url.href);qr.make();
     container.insertAdjacentHTML('beforeend',qr.createSvgTag({cellSize:3,margin:6,alt:t('link')}));
    }
    await load(false);
   },event.submitter);
  }else if(form.dataset.workAssortmentSettings){
   const p=data.products.find(row=>row.id===form.dataset.workAssortmentSettings);
   focusProduct=p.id;
   const number=field=>values.get(field)===''?null:Number(values.get(field));
   void update(async()=>{
    await endpoint('configure',{productId:p.id,revision:p.revision,kind:values.get('kind'),hidden:p.hidden,
     allowWait:values.has('allowWait'),allowRequest:values.has('allowRequest'),
     minPortions:number('minPortions'),leadMinutes:number('leadMinutes')});
    document.dispatchEvent(new Event('umma:stock-changed'));
    await load();
   },event.submitter);
  }else if(form.dataset.workAssortmentRequest){
   const r=data.requests.find(row=>row.id===form.dataset.workAssortmentRequest);
   const action=event.submitter?.value, reason=String(values.get('reason')||'').trim(), time=values.get('offeredAt');
   if(!action)return;
   void update(async()=>{
    if(action==='rejectRequest'&&!reason){form.elements.reason.focus();throw Error('ASSORTMENT_INVALID_REQUEST');}
    await endpoint(action,{requestId:r.id,revision:r.revision,decisionNote:reason,offeredAt:time?time+':00+07:00':null});
    await load();
   },event.submitter);
  }
 };
 for(const [button,mode] of buttons.map(node=>[node,node.id==='manageCafeAssortment'?'products':'requests']))
  button.addEventListener('click',()=>choose(mode));
 document.addEventListener('umma:staff-ready',event=>{
  const owner=event.detail.user.role==='super_admin';
  if(overview){
   const entry=owner?$('ownerHomeAi'):$('webOverviewStatus');
   if(entry)entry.after(demandOpen);else overview.prepend(demandOpen);
  }
  allowed=owner||(event.detail.assignments||[]).some(a=>['manager','cashier','kitchen'].includes(a.staff_role));
  void load(false);
 });
 document.addEventListener('umma:staff-tab',event=>{
  tab=event.detail;
  if(tab!=='overview'&&dialog.open&&dialog.querySelector('[data-demand-voter-list]'))dialog.close();
  if(locationLoaded!==location()){data=null;demandError=false;}
  updateButton();
  if(counterActive()){if(dialog.open&&!busy)dialog.close();return;}
  if(['portions','kitchen','orders','overview'].includes(tab))void load(false);
 });
 for(const id of ['posLocation','readyStockLocation','webOverviewLocation'])$(id)?.addEventListener('change',()=>{
  if(dialog.open&&dialog.querySelector('[data-demand-voter-list]'))dialog.close();
  data=null;demandError=false;updateButton();void load(false);
 });
 document.addEventListener('umma:stock-changed',()=>{if(!busy)void load(false);});
 document.addEventListener('umma:stock-rendered',updateButton);
 window.addEventListener('umma:languagechange',()=>{updateButton();if(dialog.open&&!dialog.querySelector('[data-demand-voter-list]'))show();});
 setInterval(()=>{if(!document.hidden&&allowed&&!busy&&!dialog.open)void load(false);},15000);
})();
