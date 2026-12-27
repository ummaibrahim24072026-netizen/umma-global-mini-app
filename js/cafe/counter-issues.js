(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const dialog=$('counterIssueDialog');
  const form=$('counterIssueForm');
  const fields=$('counterIssueFields');
  const feedback=$('counterIssueFeedback');
  const submit=$('counterIssueSubmit');
  const journal=$('counterIssueJournal');
  const kitchen=$('kitchenInternalIssues');
  const kitchenCafe=$('kitchenIssueCafe');
  const category={
    owner:'Питание владельца',staff:'Питание персонала',sadaqa:'Садака',gift:'Угощение за счёт кафе',
    waste:'Испортилось',family:'Питание семьи',credit:'Записать на счёт'
  };
  const destinations={cafe:'В кафе',school:'В школу',home:'Домой'};
  const statuses={queued:'Ждёт кухню',cooking:'Готовится',ready:'К выдаче',issued:'Выдано',cancelled:'Отменено'};
  const paymentMethods={cash:'Наличные',qr:'QR',bank_transfer:'Перевод',card:'Карта'};
  const date=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'});
  const time=new Intl.DateTimeFormat('ru',{timeZone:'Asia/Ho_Chi_Minh',dateStyle:'short',timeStyle:'short'});
  const money=amount=>new Intl.NumberFormat('ru',{maximumFractionDigits:0}).format(amount)+' ₫';
  const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const today=()=>{
    const parts=Object.fromEntries(date.formatToParts(new Date()).map(part=>[part.type,part.value]));
    return parts.year+'-'+parts.month+'-'+parts.day;
  };
  let hooks;
  let edit;
  let pending=false;
  let journalRevision=0;
  let kitchenRevision=0;
  let journalRows=new Map();
  let kitchenRows=new Map();
  let resume=null;

  function options(values){
    return Object.entries(values).map(([value,label])=>'<option value="'+esc(value)+'">'+esc(label)+'</option>').join('');
  }
  function api(action,locationId,data={}){
    return hooks.api(action,{locationId,...data},'cafe-counter-issues');
  }
  function openEditor(editing,title,markup,button){
    edit=editing;
    $('counterIssueTitle').textContent=title;
    fields.innerHTML=markup;
    feedback.textContent='';
    submit.hidden=!button;
    submit.textContent=button||'';
    if(!dialog.open)dialog.showModal();
    fields.querySelector('input:not([type=checkbox]),select')?.focus();
  }
  function issueButton(formValue){
    const reason=formValue.get('kind');
    if(reason==='waste')return 'Списать';
    return formValue.get('fulfillment')==='kitchen'?'Отправить на кухню':'Подтвердить выдачу';
  }
  function itemRows(items,products){
    const productOptions=products.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.label)+' · '+item.quantity+' в наличии</option>').join('');
    return items.map(item=>'<div class="counter-issue-item">'+
      '<label>Блюдо<select name="productId" required><option value="">Выберите блюдо</option>'+productOptions+'</select></label>'+
      '<label>Штук<input name="quantity" type="number" inputmode="numeric" min="1" max="999" required value="'+esc(item.quantity||1)+'"></label>'+
      '<button type="button" data-issue-remove aria-label="Убрать блюдо">Убрать</button></div>').join('');
  }
  function addRows(items,products){
    const root=$('counterIssueItems');
    const start=root.children.length;
    root.insertAdjacentHTML('beforeend',itemRows(items,products));
    items.forEach((item,index)=>{
      const select=root.children[start+index].querySelector('select');
      if(item.productId&&!products.some(product=>product.id===item.productId)){
        select.add(new Option(item.label,item.productId));
      }
      select.value=item.productId||'';
    });
  }
  function reasonFields(){
    const kind=form.elements.kind.value;
    const group=$('counterIssueReasonFields');
    const reason=kind==='owner'?'<p>Владелец · без оплаты</p><input type="hidden" name="staffId" value="'+esc(edit.catalog.staff.find(s=>s.owner)?.id)+'">':kind==='staff'?'<label>Сотрудник<select name="staffId" required><option value="">Выберите сотрудника</option>'+
      edit.catalog.staff.filter(s=>!s.owner).map(staff=>'<option value="'+esc(staff.id)+'">'+esc(staff.name)+'</option>').join('')+'</select></label>':
      kind==='family'?'<fieldset><legend>Куда передать еду?</legend><div class="counter-issue-choices">'+
        Object.entries(destinations).map(([key,label])=>'<label><input type="radio" name="destination" required value="'+key+'"> '+label+'</label>').join('')+'</div></fieldset>':
      kind==='credit'?'<label>На чей счёт<input name="recipient" maxlength="120" required placeholder="Имя плательщика"></label>':'';
    group.innerHTML=reason+
      '<label>'+(kind==='waste'||kind==='gift'?'Причина':'Комментарий · необязательно')+
        '<input name="note" maxlength="300" '+(kind==='waste'||kind==='gift'?'required':'')+'></label>';
    $('counterIssueFulfillment').hidden=kind==='waste';
    form.elements.fulfillment.disabled=kind==='waste';
    submit.textContent=issueButton(new FormData(form));
  }
  async function startIssue(useCart){
    if(pending||!hooks.location())return;
    const location=hooks.location();
    const items=useCart?hooks.items():[];
    if(items.some(item=>item.combo)){
      openEditor({location},'Выдать или списать','<p>Для выдачи или списания комбо выберите входящие в него блюда по отдельности.</p><button type="button" data-issue-manual>Выбрать блюда</button>');
      return;
    }
    const key=items.map(item=>item.productId+':'+item.quantity).join(',');
    openEditor({location},'Выдать или списать','<p role="status">Загружаем блюда и сотрудников…</p>');
    const loading=edit;
    try{
      const catalog=await api('catalog',location);
      if(!dialog.open||edit!==loading)return;
      const reasons=Object.fromEntries(Object.entries(category).filter(([name])=>
        (name!=='credit'||catalog.manager)&&(name!=='owner'||catalog.staff.some(s=>s.owner))));
      const canResume=resume?.location===location&&resume.useCart===useCart&&resume.key===key;
      openEditor({action:'create',location,id:canResume?resume.id:crypto.randomUUID(),catalog,useCart,key},
        'Выдать или списать',
        '<label>Для чего<select name="kind" required><option value="">Выберите причину</option>'+options(reasons)+'</select></label>'+
        '<div id="counterIssueReasonFields"></div>'+
        '<label id="counterIssueFulfillment">Когда выдать<select name="fulfillment"><option value="now">Выдать сейчас</option><option value="kitchen">Приготовить на кухне</option></select></label>'+
        '<div id="counterIssueItems"></div><button type="button" data-issue-add>+ Добавить блюдо</button>',
        'Подтвердить выдачу');
      addRows(canResume?resume.items:(items.length?items:[{}]),catalog.products);
      form.elements.fulfillment.value=canResume?(resume.prepare?'kitchen':'now'):(items.some(item=>item.planned)?'kitchen':'now');
      if(canResume){
        form.elements.kind.value=resume.kind==='staff'&&catalog.staff.some(s=>s.owner&&s.id===resume.staffId)?'owner':resume.kind;
        reasonFields();
        for(const name of ['destination','staffId','recipient','note']){
          if(form.elements[name]&&resume[name]!=null)form.elements[name].value=resume[name];
        }
      }
      fields.querySelector('select')?.focus();
    }catch(error){
      if(dialog.open&&edit===loading)feedback.textContent=error.message;
    }
  }
  function openPayment(row){
    openEditor({action:'pay',location:hooks.location(),id:row.id,amount:row.amount},'Принять оплату',
      '<p>Счёт на имя '+esc(row.recipient)+' · <strong>'+money(row.amount)+'</strong></p>'+
      '<label>Способ оплаты<select name="method">'+options({cash:'Наличные',qr:'QR',bank_transfer:'Перевод'})+'</select></label>'+
      '<label id="counterIssuePaymentReference" hidden>Номер операции<input name="reference" maxlength="120"></label>'+
      '<label><input type="checkbox" required> Получена полная сумма '+money(row.amount)+'</label>','Подтвердить оплату');
  }
  function openCancel(row){
    openEditor({action:'cancel',location:hooks.location(),id:row.id},'Отменить запись',
      '<label>Причина отмены<input name="note" maxlength="300" required></label>'+
      (row.status==='issued'?'<label><input name="restore" type="checkbox" required> Вернуть ошибочно списанные порции в остаток</label>':''),
      'Подтвердить отмену');
  }
  function rowMarkup(row,manager,isKitchen){
    const title=category[row.ownerMeal?'owner':row.kind]+(row.destination?' · '+destinations[row.destination]:'');
    const status=row.status==='issued'&&row.kind==='credit'?(row.paidAt?'Оплачен':'К оплате'):
      row.kind==='waste'&&row.status==='issued'?'Списано':statuses[row.status];
    const button=(action,label)=>'<button type="button" data-issue-action="'+action+'" data-issue-id="'+esc(row.id)+'">'+label+'</button>';
    return '<article class="counter-internal-issue"><strong>'+esc(title)+'</strong>'+
      '<p>'+esc(status)+(row.orderNumber?' · №'+esc(row.orderNumber):'')+' · '+esc(time.format(new Date(row.issuedAt||row.createdAt)))+'</p>'+
      (row.recipient?'<p>'+esc(row.recipient)+'</p>':'')+
      (row.actor?'<p>Оформил: '+esc(row.actor)+'</p>':'')+
      (row.note?'<p>'+esc(row.note)+'</p>':'')+
      (row.cancelReason?'<p>Причина отмены: '+esc(row.cancelReason)+'</p>':'')+
      '<ul>'+row.items.map(item=>'<li>'+esc(item.label)+' × '+item.quantity+
        (row.kind==='staff'&&!isKitchen?' · меню '+money(item.menu)+
          (manager&&row.status==='issued'?(item.cost!=null?' · себест. '+money(item.cost)+(item.source==='manual'?' (вручную)':!item.source?' (архив)':''):
            row.canCost?' <button type="button" data-issue-id="'+esc(row.id)+'" data-issue-action="cost" data-product="'+esc(item.productId)+'">Указать себестоимость</button>':' · нет себестоимости'):''):'')+'</li>').join('')+'</ul>'+
      (row.stockBypassed?'<p><strong>Без списания остатка</strong></p>':'')+
      (row.kind==='staff'&&!isKitchen?'<p>Без оплаты · по меню '+money(row.amount)+'</p>':'')+
      (row.kind==='credit'?'<p>'+money(row.amount)+
        (row.paidAt?' · '+esc(paymentMethods[row.method]||'')+(row.reference?' · '+esc(row.reference):''):'')+'</p>':'')+
      (manager&&row.kind!=='credit'&&row.status==='issued'?
        '<p>Себестоимость: '+(row.unknownCost===row.units?'нет данных':money(row.cost))+
        (row.unknownCost?' · без себестоимости: '+row.unknownCost+' шт.':'')+'</p>':'')+
      '<div class="counter-issue-choices">'+
      (isKitchen&&row.status==='queued'?button('start','Начать готовить'):'')+
      (isKitchen&&row.status==='cooking'?button('ready','Готово'):'')+
      (!isKitchen&&row.status==='ready'?button('issue','Выдано'):'')+
      (!isKitchen&&row.canPay&&row.kind==='credit'&&!row.paidAt&&row.status==='issued'?button('pay','Принять оплату'):'')+
      (!isKitchen&&manager&&!row.paidAt&&row.status!=='cancelled'?button('cancel','Отменить'):'')+
      '</div></article>';
  }
  function report(rows,manager){
    const totals=new Map();
    const meals={units:0,cost:0,missing:0,menu:0,bypass:0};
    const staffTotals={...meals};
    const summary=entry=>entry.units+' шт. · по меню '+money(entry.menu)+
      (manager?' · себестоимость '+(entry.missing===entry.units?'не указана':money(entry.cost))+
        (entry.missing?' · без оценки '+entry.missing+' шт.':''):'')+
      (entry.bypass?' · без списания '+entry.bypass+' шт.':'');
    let received=0;
    let due=0;
    for(const row of rows){
      if(row.kind==='credit'&&row.status==='issued'){
        if(row.paidInPeriod)received+=Number(row.amount);
        if(!row.paidAt)due+=Number(row.amount);
      }
      if(row.status!=='issued'||!row.issuedInPeriod||row.kind==='credit')continue;
      const name=row.kind==='staff'?(row.ownerMeal?'Владелец':'Сотрудник · '+row.recipient):category[row.kind]+(row.destination?' · '+destinations[row.destination]:'');
      const entry=totals.get(name)||{units:0,cost:0,missing:0,menu:0,bypass:0,meal:row.kind==='staff'};
      entry.menu+=Number(row.amount);
      if(row.stockBypassed)entry.bypass+=Number(row.units);
      if(entry.meal){
        if(!row.ownerMeal){
          staffTotals.units+=Number(row.units);
          staffTotals.menu+=Number(row.amount);
          staffTotals.cost+=Number(row.cost||0);
          staffTotals.missing+=Number(row.unknownCost||0);
          if(row.stockBypassed)staffTotals.bypass+=Number(row.units);
        }
        meals.units+=Number(row.units);
        meals.cost+=Number(row.cost||0);
        meals.missing+=Number(row.unknownCost||0);
        meals.menu+=Number(row.amount);
        if(row.stockBypassed)meals.bypass+=Number(row.units);
      }
      entry.units+=Number(row.units);
      entry.cost+=Number(row.cost||0);
      entry.missing+=Number(row.unknownCost||0);
      totals.set(name,entry);
    }
    return (meals.units?'<p><strong>Владелец и персонал</strong><br>'+summary(meals)+'</p>':'')+(staffTotals.units?'<p><strong>Персонал всего</strong><br>'+summary(staffTotals)+'</p>':'')+'<dl>'+[...totals].map(([label,entry])=>'<div><dt>'+esc(label)+'</dt><dd>'+(entry.meal?summary(entry):entry.units+' шт.'+
      (manager&&entry.missing<entry.units?' · '+money(entry.cost):'')+
      (manager&&entry.missing?' · без себестоимости: '+entry.missing+' шт.':''))+'</dd></div>').join('')+
      '<div><dt>Получено по счетам за период</dt><dd>'+money(received)+'</dd></div>'+
      '<div><dt>Открытые счета</dt><dd>'+money(due)+'</dd></div></dl>';
  }
  async function load(isKitchen,quiet=false){
    const target=isKitchen?kitchen:journal;
    const location=isKitchen?kitchenCafe.value:hooks.location();
    if(target.hidden||!location||(!isKitchen&&!journal.open))return;
    const revision=isKitchen?++kitchenRevision:++journalRevision;
    const current=()=>isKitchen?revision===kitchenRevision&&kitchenCafe.value===location:
      revision===journalRevision&&hooks.location()===location&&journal.open;
    const status=$(isKitchen?'kitchenIssueStatus':'counterIssueStatus');
    const root=$(isKitchen?'kitchenIssueRows':'counterIssueRows');
    if(!quiet)status.textContent='Загружаем…';
    try{
      const data=await api(isKitchen?'kitchenList':'list',location,isKitchen?{}:{
        day:$('counterIssueDay').value,endDay:$('counterIssueEndDay').value
      });
      if(!current())return;
      const operations=data.operations.filter(row=>row.kind!=='payer');
      const rows=new Map(operations.map(row=>[row.id,row]));
      if(isKitchen)kitchenRows=rows;
      else{
        journalRows=rows;
        $('counterIssueReport').innerHTML=report(operations,data.manager);

      }
      const markup=operations.map(row=>rowMarkup(row,data.manager,isKitchen)).join('');
      if(root.dataset.rendered!==markup){
        root.innerHTML=markup;
        root.dataset.rendered=markup;
      }
      status.textContent=operations.length?'':(isKitchen?'Нет внутренних выдач в работе.':'Операций за период нет.');
    }catch(error){
      if(current())status.textContent=error.message;
    }
  }
  async function advance(event,isKitchen){
    const button=event.target.closest('[data-issue-action]');
    if(!button||button.disabled)return;
    const row=(isKitchen?kitchenRows:journalRows).get(button.dataset.issueId);
    const action=button.dataset.issueAction;
    if(!row)return;
    if(action==='cost'){
      const item=row.items.find(i=>i.productId===button.dataset.product);
      if(item&&row.canCost)costEditor(hooks.location(),[item],row.id);
      return;
    }
    if(action==='pay'){openPayment(row);return;}
    if(action==='cancel'){openCancel(row);return;}
    const location=isKitchen?kitchenCafe.value:hooks.location();
    const status=$(isKitchen?'kitchenIssueStatus':'counterIssueStatus');
    button.disabled=true;
    try{
      await api(action,location,{id:row.id});
      hooks.stockChanged();
      await load(isKitchen);
    }catch(error){status.textContent=error.message;}
    finally{button.disabled=false;}
  }

  form.addEventListener('change',event=>{
    const name=event.target.name;
    if(name==='kind')reasonFields();
    if(name==='fulfillment')submit.textContent=issueButton(new FormData(form));
    if(name==='method'){
      const transfer=form.elements.method.value!=='cash';
      $('counterIssuePaymentReference').hidden=!transfer;
      form.elements.reference.required=transfer;
    }
  });
  fields.addEventListener('click',event=>{
    if(pending)return;
    if(event.target.closest('[data-issue-manual]'))void startIssue(false);
    if(event.target.closest('[data-issue-add]')&&$('counterIssueItems').children.length<100){
      addRows([{}],edit.catalog.products);
      $('counterIssueItems').lastElementChild.querySelector('select').focus();
    }
    if(event.target.closest('[data-issue-remove]')&&$('counterIssueItems').children.length>1){
      event.target.closest('.counter-issue-item').remove();
    }
  });
  $('counterIssueClose').onclick=()=>{if(!pending)dialog.close();};
  dialog.addEventListener('cancel',event=>{if(pending)event.preventDefault();});
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(pending||!edit?.action)return;
    const current=edit;
    const data=new FormData(form);
    const payload=Object.fromEntries(data);
    delete payload.productId;
    delete payload.quantity;
    delete payload.fulfillment;
    if(current.id)payload.id=current.id;
    if(current.action==='create'&&!current.rate){
      if(payload.kind==='owner')payload.kind='staff';
      payload.prepare=data.get('fulfillment')==='kitchen'&&payload.kind!=='waste';
      payload.items=data.getAll('productId').map((productId,index)=>({productId,quantity:Number(data.getAll('quantity')[index])}));
      resume={location:current.location,useCart:current.useCart,key:current.key,...payload};
    }
    if(current.action==='pay')payload.amount=Number(current.amount);
    if(current.action==='cancel')payload.restore=data.has('restore');
    pending=true;
    fields.inert=true;
    $('counterIssueClose').disabled=true;
    submit.disabled=true;
    feedback.textContent='Сохраняем…';
    try{
      await api(current.action,current.location,payload);
      if(current.action==='create'&&!current.rate){
        resume=null;
        if(current.useCart)hooks.removeIssuedItems(current.key,current.location,payload.items);
        hooks.notice(payload.prepare?'Выдача отправлена на кухню.':payload.kind==='waste'?'Порции списаны.':'Выдача сохранена.');
      }
      dialog.close();
      if(!current.rate)hooks.stockChanged();
      else hooks.notice('Себестоимость сохранена.');
      void load(false);
    }catch(error){
      if(current.action==='create'&&!current.rate&&error.status>=400&&error.status<500){
        resume=null;
      }
      feedback.textContent=error.message;
    }finally{
      pending=false;
      fields.inert=false;
      $('counterIssueClose').disabled=false;
      submit.disabled=false;
    }
  });
  function costEditor(location,products,issueId){
    openEditor({action:'create',rate:true,location},'Себестоимость питания',
      '<input type="hidden" name="kind" value="meal_cost">'+
      (issueId?'<input type="hidden" name="issueId" value="'+esc(issueId)+'">':'')+
      '<label>Блюдо<select name="mealProduct" required>'+ (issueId?'':'<option value="">Выберите блюдо</option>')+
      products.map(p=>'<option value="'+esc(p.productId||p.id)+'">'+esc(p.label)+(p.rate?' · '+money(p.rate):'')+'</option>').join('')+'</select></label>'+
      '<label>Себестоимость 1 шт., ₫<input name="cost" type="number" inputmode="numeric" min="1" max="999999999" required></label>'+
      '<p>'+(issueId?'Для этой выдачи и следующих. ':'Для следующих выдач. ')+
      'Используется, если нет оценки склада или готовой партии. Остаток и касса не изменятся.</p>','Сохранить');
  }
  $('mealRates').onclick=async()=>{
    const location=hooks.location();
    try{
      const catalog=await api('catalog',location);
      if(catalog.owner&&location===hooks.location()&&!dialog.open)costEditor(location,catalog.products);
    }catch(error){$('counterIssueStatus').textContent=error.message;}
  };
  $('counterIssueOpen').onclick=()=>void startIssue(true);
  $('counterIssueManual').onclick=()=>void startIssue(false);
  $('counterIssueRefresh').onclick=()=>void load(false);
  $('counterIssueDay').onchange=()=>{
    if($('counterIssueEndDay').value<$('counterIssueDay').value)$('counterIssueEndDay').value=$('counterIssueDay').value;
    void load(false);
  };
  $('counterIssueEndDay').onchange=()=>void load(false);
  $('counterIssueRows').onclick=event=>void advance(event,false);
  journal.addEventListener('toggle',()=>{if(journal.open)void load(false);});
  kitchenCafe.onchange=()=>void load(true);
  $('kitchenIssueRows').onclick=event=>void advance(event,true);
  document.addEventListener('umma:staff-ready',({detail})=>{
    const owner=detail.user.role==='super_admin';
    $('mealRates').hidden=!owner;
    const roles=detail.assignments||[];
    const locations=detail.locations.filter(location=>owner||roles.some(role=>role.location_id===location.id&&['manager','kitchen'].includes(role.staff_role)));
    kitchenCafe.replaceChildren(...locations.map(location=>new Option(location.name,location.id)));
    kitchenCafe.closest('label').hidden=locations.length<2;
    kitchen.hidden=!locations.length;
    $('counterIssueDay').value=today();
    $('counterIssueEndDay').value=today();
  });
  document.addEventListener('umma:staff-tab',({detail})=>{
    const visible=detail==='kitchen'&&kitchenCafe.options.length>0;
    kitchen.hidden=!visible;
    if(visible)void load(true);
  });
  window.ummaCounterIssues={
    setup(callbacks){hooks=callbacks;},
    stock(location,hasItems,busy){
      $('counterIssueOpen').hidden=!hasItems;
      $('counterIssueOpen').disabled=busy;
      $('counterIssueManual').disabled=busy||!location;
    },
    location(){

      journalRows.clear();
      $('counterIssueRows').replaceChildren();
      delete $('counterIssueRows').dataset.rendered;
      $('counterIssueReport').replaceChildren();
      if(journal.open)void load(false);
    }
  };
  setInterval(()=>{
    if(!hooks||document.hidden)return;
    if(!journal.closest('#counterOrders').hidden)void load(false,true);
    if(!kitchen.closest('#cafeKitchenPage').hidden&&document.body.dataset.workspace==='kitchen')void load(true,true);
  },6000);
})();
