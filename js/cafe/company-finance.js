(() => {
  'use strict';
  const zone='Asia/Ho_Chi_Minh';
  const day=delta=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date(Date.now()+delta*86400000));
  const planned = [
    {key:'planned:kitchen',kind:'kitchen',name:'Центральная кухня',description:'Город пока не указан.'},
  ];
  const groups={all:'Вся компания',cafe:'Все кафе',market:'Все точки UMMA Market',kitchen:'Центральная кухня'};
  const fields=['orders','order_value','paid','gross','qr','cash','transfer','courier','other','refunded'];
  const node=(tag,text,className)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(className)el.className=className;return el;};
  const numeric=(obj,key)=>Number.isFinite(Number(obj[key]))&&obj[key]!=null?Number(obj[key]):null;
  const sum=(rows,key)=>rows.reduce((acc,r)=>acc+Number(r[key]||0),0);
  window.ummaCompanyFinance=({api,money,visible,openCafe,selectCafe,expenseVisible=visible})=>{
    const $=id=>document.getElementById(id), root=$('ownerCompany');
    if(!root)return null;
    const scope=$('companyScope'),period=$('companyPeriod'),dates=$('companyDates'),report=$('companyReport'),status=$('companyStatus');
    let data,range,selectedRange,inFlight,lastKey,loadedAt=0,attemptAt=0;
    function rangeNow(){
      const today=day(0);
      if(period.value==='custom')return selectedRange||{from:today,to:today};
      if(period.value==='yesterday')return {from:day(-1),to:day(-1)};
      if(period.value==='week')return {from:day(-6),to:today};
      if(period.value==='month')return {from:today.slice(0,8)+'01',to:today};
      return {from:today,to:today};
    }
    const trigger=$('companyPicker'), dialog=$('companyDirectory'), list=$('companyChoices');
    const cityName=value=>{
      const name=String(value||'').trim();
      const norm=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
      return new Map([['nha trang','Нячанг'],['phu quoc','Фукуок'],['da nang','Дананг'],['ha noi','Ханой'],['ho chi minh','Хошимин']]).get(norm)||name||'Город не указан';
    };
    let choices=[];
    function setOptions(){
      const selected=scope.value;
      const locations=new Map((data.locations||[]).map(l=>[l.id,l]));
      const units=data.units.map(u=>{
        const l=locations.get(u.location_id);
        const city=cityName(l?.city||u.city);
        const market=u.kind==='market';
        const origin=l?.name||data.units.find(c=>c.kind==='cafe'&&c.location_id===u.location_id)?.name;
        const title=market&&/^UMMA Market\s*[—-]\s*Nha Trang$/i.test(u.name)?'UMMA Market':u.name;
        const note=market?'Отправка · '+(origin||'точка не указана'):(l?.address||'');
        return {key:u.key,title,city,kind:u.kind,note,archive:!u.active,
          state:!u.active?'Архив':!u.sales_enabled?'Продажи выключены':''};
      });
      for(const e of data.expenses){
        if(data.units.some(u=>u.location_id===e.location_id))continue;
        const l=locations.get(e.location_id);
        const kitchen=['central_kitchen','kitchen'].includes(e.location_type||l?.type);
        units.push({key:'expense:'+e.location_id,title:e.name,city:cityName(l?.city||e.city),
          kind:kitchen?'kitchen':'warehouse',note:'Только расходы',archive:e.active===false});
      }
      choices=[{key:'all',title:groups.all}];
      for(const kind of ['cafe','market']){
        const count=units.filter(u=>u.kind===kind).length;
        if(count>1)choices.push({key:'group:'+kind,title:kind==='cafe'?'Все кафе':'Весь UMMA Market',note:String(count)});
      }
      choices.push(...units);
      if(!units.some(u=>u.kind==='kitchen'&&!u.archive))choices.push({key:'planned:kitchen',title:'Центральная кухня',note:'Не подключена · город не указан'});
      scope.replaceChildren(...choices.map(c=>new Option(c.title,c.key)));
      scope.value=choices.some(c=>c.key===selected)?selected:'all';
      trigger.disabled=false;
      if(dialog.open)drawDirectory();
    }
    function drawDirectory(){
      list.replaceChildren();
      const add=(parent,c)=>{
        const b=node('button');b.type='button';b.dataset.choice=c.key;
        b.setAttribute('aria-pressed',String(scope.value===c.key));
        const info=node('span');info.append(node('strong',c.title));
        if(c.note)info.append(node('small',c.note));
        if(c.state)info.append(node('small',c.state,'directory-state'));
        b.append(info,node('b',scope.value===c.key?'✓':'›'));
        b.onclick=()=>{dialog.close();scope.value=c.key;scope.onchange();};
        parent.append(b);
      };
      for(const c of choices.filter(c=>!c.city&&c.key!=='planned:kitchen'))add(list,c);
      const active=choices.filter(c=>c.city&&!c.archive);
      const cities=[...new Set(active.map(c=>c.city))].sort((a,b)=>a.localeCompare(b,'ru'));
      for(const city of cities){
        const section=node('details');
        const rows=active.filter(c=>c.city===city);
        section.open=cities.length===1||rows.some(c=>c.key===scope.value)||(!active.some(c=>c.key===scope.value)&&city===cities[0]);
        const summary=node('summary',city);
        const count=rows.filter(c=>c.kind==='cafe').length;
        if(count)summary.append(node('small',count+' кафе'));
        section.append(summary);
        for(const [kind,label] of Object.entries({cafe:'Кафе',market:'UMMA Market',warehouse:'Склад',kitchen:'Центральная кухня'})){
          const items=rows.filter(c=>c.kind===kind);
          if(!items.length)continue;
          if(items.length!==1||items[0].title!==label)section.append(node('h4',label));
          for(const c of items)add(section,c);
        }
        list.append(section);
      }
      for(const c of choices.filter(c=>c.key==='planned:kitchen'))add(list,c);
      const archived=choices.filter(c=>c.archive);
      if(archived.length){
        const section=node('details');section.open=archived.some(c=>c.key===scope.value);
        section.append(node('summary','Архив · '+archived.length));
        for(const c of archived)add(section,{...c,title:c.city+' · '+c.title});
        list.append(section);
      }
    }
    trigger.onclick=()=>{
      if(!data)return;
      drawDirectory();dialog.showModal();
      list.querySelector('[aria-pressed=true]')?.focus();
    };
    $('companyClose').onclick=()=>dialog.close();
    dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
    function syncTrigger(){
      const c=choices.find(c=>c.key===scope.value);
      trigger.replaceChildren(node('strong',c?.title||groups.all));
      if(c?.city)trigger.append(node('small',c.city));
    }
    function selectScope(){
      const key=scope.value;
      if(key==='all')return {rows:data.units,plans:planned.filter(p=>choices.some(c=>c.key===p.key)),scope:'all',label:groups.all};
      if(key.startsWith('group:')){
        const kind=key.slice(6);
        return {rows:data.units.filter(u=>u.kind===kind),plans:planned.filter(u=>u.kind===kind),scope:kind,label:groups[kind]};
      }
      if(key.startsWith('expense:')){
        const e=data.expenses.find(e=>'expense:'+e.location_id===key);
        return {rows:[],plans:[],scope:'expense',label:e?.name||'Склад',expenseLocation:e?.location_id};
      }
      const row=data.units.find(u=>u.key===key), plan=planned.find(u=>u.key===key);
      return {rows:row?[row]:[],plans:plan?[plan]:[],scope:row?.kind||plan?.kind,label:row?.name||plan?.name||'Подразделение',individual:row};
    }
    function showUnits(rows,plans){
      const list=$('companyUnits');list.replaceChildren();
      for(const u of rows){
        const card=node('article',null,'owner-company-unit');
        const title=node('div',null,'owner-company-unit-title');
        const city=choices.find(c=>c.key===u.key)?.city;
        title.append(node('strong',u.name),node('small',!u.active?'Архив · операции за период':!u.sales_enabled?'Продажи отключены':u.kind==='cafe'?'Кафе · '+city:'UMMA Market · '+city));
        const value=node('div',null,'owner-company-unit-value');
        value.append(node('b',money(u.gross)),node('small','Заказов · '+u.orders+' / с оплатой · '+u.paid));
        const head=node('div',null,'owner-company-unit-head');head.append(title,value);card.append(head);
        const actions=node('div',null,'owner-company-unit-actions');
        const select=node('button','Сводка точки');select.type='button';select.onclick=()=>{scope.value=u.key;scope.onchange();root.scrollIntoView?.({block:'start'});};actions.append(select);
        if(u.kind==='cafe'&&u.active){
          const details=node('button','Заказы и оплаты →');details.type='button';details.onclick=()=>openCafe(u.location_id,range);
          actions.append(details);
        }
        card.append(actions);list.append(card);
      }
      for(const u of plans){
        const card=node('article',null,'owner-company-unit owner-company-planned');
        const title=node('div',null,'owner-company-unit-title');title.append(node('strong',u.name),node('small',u.description));
        const badge=node('span','Не подключено','owner-planned-badge');
        const head=node('div',null,'owner-company-unit-head');head.append(title,badge);card.append(head);list.append(card);
      }
      if(!rows.length&&!plans.length)list.append(node('p','Нет зарегистрированных точек в этом направлении.'));
    }
    let prior, priorRequest, comparing=false;
    const shift=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
    const short=date=>date.slice(8)+'.'+date.slice(5,7);
    const caption=r=>short(r.from)+(r.from===r.to?'':'–'+short(r.to));
    const total=items=>sum(items,'gross')-sum(items,'refunded');
    function change(now,before){
      if(before==null)return 'Нет сравнения';
      if(before<=0)return 'Ранее '+money(before);
      const pct=(now-before)*100/before;
      return (pct>0?'+':'')+pct.toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
    }
    function previous(r){
      const days=1+(Date.parse(r.to)-Date.parse(r.from))/86400000;
      return {from:shift(r.from,-days),to:shift(r.from,-1)};
    }
    function drawControl(rows,v,kind){
      const linked=rows.length>0, old=previous(range);
      const priorRows=prior?.units.filter(u=>kind==='all'||(scope.value.startsWith('group:')?u.kind===kind:u.key===scope.value));
      const previousAmount=priorRows?.length?total(priorRows):null;
      const label=caption(old)+(range.to===day(0)?' · текущий день ещё идёт':'');
      $('controlNet').textContent=linked?money(v.net):'Нет данных';
      $('controlPaid').textContent=linked?String(v.paid):'—';
      $('controlOrders').textContent=linked?String(v.orders):'—';
      $('controlOrderValue').textContent=linked?money(v.order_value):'—';
      $('controlAverage').textContent=v.paid?money(Math.round(v.gross/v.paid)):'—';
      $('controlRefunds').textContent=linked?money(v.refunded):'—';
      $('controlDelta').textContent=linked?(comparing?'Сравниваем…':change(v.net,previousAmount)+' · база '+label):$('companyCoverage').textContent;
      $('controlDates').textContent='После возвратов · '+caption(range)+' / '+label;
      const list=$('controlRows');list.replaceChildren();
      const line=(title,now,before)=>{
        const row=node('div'),info=node('div');
        info.append(node('strong',title),node('small',before==null?'Нет базы сравнения':'Ранее '+money(before)));
        const value=node('div');value.append(node('strong',money(now)),node('small',comparing?'…':change(now,before)));
        row.append(info,value);list.append(row);
      };
      if(!linked)list.append(node('p',$('companyCoverage').textContent));
      else {
        line('Итого',v.net,previousAmount);
        const same=rows.filter(u=>priorRows?.some(o=>o.key===u.key&&Number(o.paid)>0)&&Number(u.paid)>0);
        if(same.length&&rows.length>1)line('С оплатами в обоих периодах · '+same.length,total(same),total(priorRows.filter(o=>same.some(u=>u.key===o.key))));
        for(const u of [...rows].sort((a,b)=>total([b])-total([a]))){
          const oldUnit=priorRows?.find(o=>o.key===u.key);
          line(u.name+' · '+(u.kind==='cafe'?'Кафе':'Market'),total([u]),oldUnit?total([oldUnit]):null);
        }
      }
    }
    async function compare(r){
      const ticket={};priorRequest=ticket;
      try{
        const result=await api('companyReport',previous(r),'cafe-manager-sales');
        if(ticket===priorRequest&&data&&range===r)prior=validate(result);
      }catch{if(ticket===priorRequest)prior=undefined;}
      finally{
        if(ticket===priorRequest&&data&&range===r){
          comparing=false;
          const {rows,scope:kind}=selectScope();
          const v=Object.fromEntries(fields.map(k=>[k,sum(rows,k)]));
          drawControl(rows,{...v,net:v.gross-v.refunded},kind);
        }
      }
    }
    function render(){
      syncTrigger();
      if(!data)return;
      const {rows,plans,scope:kind,label,expenseLocation}=selectScope();
      const covered=kind==='all'||rows.length>0;
      const values=covered?Object.fromEntries(fields.map(k=>[k,sum(rows,k)])):{};
      root.dataset.companyCoverage=covered?'connected':kind==='expense'?'expense':'planned';
      if(covered){values.net=values.gross-values.refunded;values.bank=values.qr+values.transfer;}
      $('companyScopeLabel').textContent=label;
      $('companyCoverage').textContent=covered?(kind==='all'?'Кафе и UMMA Market · только подключённые источники. Не прибыль.':'Учтённые внешние оплаты выбранного подразделения. Не прибыль.'):kind==='expense'?'Учтённые расходы подразделения. Отдельный канал продаж не настроен.':'Подразделение ещё не подключено. Финансовые данные отсутствуют.';
      const expenses=kind==='all'?data.expenses:kind==='cafe'?data.expenses.filter(e=>rows.some(u=>u.location_id===e.location_id)):kind==='expense'?data.expenses.filter(e=>e.location_id===expenseLocation):[];
      if(kind==='all'||kind==='expense'||kind==='cafe'&&rows.length){
        values.purchases=sum(expenses,'purchases');values.operating=sum(expenses,'operating');values.expenseOther=sum(expenses,'other');
      }
      $('companyExpenseNote').textContent=kind==='all'?'*Без отменённых. Расходы из существующего журнала по физическим точкам; не прибыль.':kind==='cafe'?'*Без отменённых. Расходы по адресу точки, включая общие расходы, пока без распределения по направлениям.':kind==='expense'?'Расходы из имеющегося журнала подразделения. Не полная себестоимость.':'*Без отменённых. Расходы по этому направлению пока не распределены отдельно.';
      for(const field of root.querySelectorAll('[data-company-money]')){
        const k=field.dataset.companyMoney,n=values[k];
        field.textContent=n==null?'—':['orders','paid'].includes(k)?String(n):money(n);
      }
      showUnits(rows,plans);
      $('companyUnits').closest('section').hidden=kind==='expense';
      const expenseList=$('companyExpenseRows');expenseList.replaceChildren();
      for(const e of expenses){
        const card=node('div',null,'owner-company-expense-row');
        card.append(node('strong',e.name),node('span',money(Number(e.purchases)+Number(e.operating)+Number(e.other))));
        expenseList.append(card);
      }
      $('companyExpenseDetails').hidden=!expenses.length;
      const flags=[];
      if(kind==='all'){
        const warn=(key,title)=>{if(data[key]>0)flags.push(title+': '+money(data[key]));};
        warn('unallocatedReceipts','Оплаты без привязки к подразделению');
        warn('unallocatedRefunds','Возвраты без привязки');
        warn('creditReceipts','Погашение долгов по стойке (отдельный источник)');
        warn('unallocatedWholesale','Оптовые B2B поступления без классификации');
      }
      $('companyUnallocated').hidden=!flags.length;
      $('companyUnallocated').textContent=flags.length?flags.join(' · ')+'. Не включены в сводку внешних оплат до сверки.':'';
      drawControl(rows,values,kind);
      report.hidden=false;
    }
    function validate(result){
      if(!Array.isArray(result.units)||!Array.isArray(result.expenses))throw Error('Отчёт компании недоступен.');
      const seen=new Set();
      for(const u of result.units){
        if(!['cafe','market'].includes(u.kind)||typeof u.key!=='string'||seen.has(u.key)||typeof u.name!=='string'||fields.some(k=>numeric(u,k)==null))throw Error('Некорректная сводка подразделения.');
        if(Number(u.gross)!==['qr','cash','transfer','courier','other'].reduce((v,k)=>v+Number(u[k]),0))throw Error('Суммы оплат не сходятся.');
        seen.add(u.key);
      }
      for(const e of result.expenses)if(['purchases','operating','other'].some(k=>numeric(e,k)==null))throw Error('Некорректный журнал расходов.');
      return result;
    }
    async function refresh(force=false){
      if(!visible()||document.hidden)return;
      const r=rangeNow(),key=r.from+'/'+r.to;
      if(inFlight?.key===key||(!force&&lastKey===key&&Date.now()-loadedAt<90000)||(!force&&lastKey===key&&Date.now()-attemptAt<30000))return;
      if(lastKey!==key){report.hidden=true;data=undefined;trigger.disabled=true;if(dialog.open)dialog.close();loadedAt=0;status.textContent='Загрузка отчёта…';}
      const request={key};inFlight=request;attemptAt=Date.now();lastKey=key;
      try{
        const result=await api('companyReport',r,'cafe-manager-sales');
        if(inFlight!==request||!visible()||rangeNow().from!==r.from||rangeNow().to!==r.to)return;
        data=validate(result);range=r;loadedAt=Date.now();prior=undefined;comparing=true;void compare(r);
        setOptions();render();status.textContent='Обновлено в '+new Intl.DateTimeFormat('ru-RU',{timeZone:zone,hour:'2-digit',minute:'2-digit'}).format(new Date())+' · '+r.from+(r.from!==r.to?' — '+r.to:'');
      }catch(error){
        if(inFlight!==request||!visible())return;
        if([401,403].includes(error.status)){data=undefined;trigger.disabled=true;if(dialog.open)dialog.close();report.hidden=true;loadedAt=0;}
        status.textContent=data?'Не обновлено · последние полученные данные':'Отчёт компании пока недоступен. '+error.message;
      }finally{if(inFlight===request)inFlight=undefined;}
    }
    scope.onchange=()=>{
      render();
      const u=data?.units.find(u=>u.key===scope.value);
      if(u?.kind==='cafe')selectCafe?.(u.location_id);
    };
    period.onchange=()=>{dates.hidden=period.value!=='custom';if(!dates.hidden){selectedRange=range||{from:day(0),to:day(0)};dates.elements.start.value=selectedRange?.from||day(0);dates.elements.end.value=selectedRange?.to||day(0);return;}void refresh(true);};
    dates.onsubmit=e=>{e.preventDefault();const from=dates.elements.start.value,to=dates.elements.end.value;if(!from||!to||from>to||to>day(0)||Date.parse(to)-Date.parse(from)>30*86400000){status.textContent='Выберите период до 31 дня, не позднее сегодня.';return;}selectedRange={from,to};void refresh(true);};
    window.ummaFinanceExpenses?.({api,money,visible:expenseVisible,onChanged:()=>void refresh(true)});
    return {refresh};
  };
})();
