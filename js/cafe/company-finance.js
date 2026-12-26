(() => {
  'use strict';
  const zone='Asia/Ho_Chi_Minh';
  const day=delta=>new Intl.DateTimeFormat('sv-SE',{timeZone:zone}).format(new Date(Date.now()+delta*86400000));
  const planned = [
    {key:'planned:kitchen',kind:'kitchen',name:'Центральная кухня',description:'Внутренние поставки и внешние продажи. Не подключена.'},
    {key:'planned:darkstore',kind:'darkstore',name:'Дарксторы',description:'Нет зарегистрированных подразделений этого типа.'}
  ];
  const groups={all:'Вся компания',cafe:'Все кафе',market:'Все точки UMMA Market',kitchen:'Центральная кухня',darkstore:'Все дарксторы'};
  const fields=['orders','order_value','paid','gross','qr','cash','transfer','courier','other','refunded'];
  const node=(tag,text,className)=>{const el=document.createElement(tag);if(text!=null)el.textContent=text;if(className)el.className=className;return el;};
  const numeric=(obj,key)=>Number.isFinite(Number(obj[key]))&&obj[key]!=null?Number(obj[key]):null;
  const sum=(rows,key)=>rows.reduce((acc,r)=>acc+Number(r[key]||0),0);
  window.ummaCompanyFinance=({api,money,visible,openCafe})=>{
    const $=id=>document.getElementById(id), root=$('ownerCompany');
    if(!root)return null;
    const scope=$('companyScope'),period=$('companyPeriod'),dates=$('companyDates'),report=$('companyReport'),status=$('companyStatus');
    let data,range,selectedRange,requestedScope,inFlight,lastKey,loadedAt=0,attemptAt=0;
    function rangeNow(){
      const today=day(0);
      if(period.value==='custom')return selectedRange||{from:today,to:today};
      if(period.value==='yesterday')return {from:day(-1),to:day(-1)};
      if(period.value==='month')return {from:today.slice(0,8)+'01',to:today};
      return {from:today,to:today};
    }
    function setOptions(){
      const selected=requestedScope??scope.value;
      requestedScope=undefined;
      scope.replaceChildren();
      const add=(parent,key,label)=>{const opt=node('option',label);opt.value=key;parent.append(opt);};
      add(scope,'all',groups.all);
      for(const kind of ['cafe','market','kitchen','darkstore']){
        const group=node('optgroup');group.label=groups[kind];scope.append(group);
        if(kind!=='kitchen')add(group,'group:'+kind,groups[kind]);
        const rows=[...data.units.filter(u=>u.kind===kind),...planned.filter(u=>u.kind===kind)];
        for(const u of rows)add(group,u.key,u.name+(u.key.startsWith('planned:')?' · не подключено':!u.active?' · архив':!u.sales_enabled?' · продажи выключены':''));
      }
      const warehouses=data.expenses.filter(e=>!data.units.some(u=>u.location_id===e.location_id));
      if(warehouses.length){
        const group=node('optgroup');group.label='Физические склады · расходы';scope.append(group);
        for(const e of warehouses)add(group,'expense:'+e.location_id,e.name+' · расходы');
      }
      if([...scope.options].some(o=>o.value===selected))scope.value=selected;
      else scope.value='all';
    }
    function selectScope(){
      const key=scope.value;
      if(key==='all')return {rows:data.units,plans:planned,scope:'all',label:groups.all};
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
        title.append(node('strong',u.name),node('small',!u.active?'Архив · операции за период':!u.sales_enabled?'Продажи отключены':u.kind==='cafe'?'Кафе':'UMMA Market'));
        const value=node('div',null,'owner-company-unit-value');
        value.append(node('b',money(u.gross)),node('small',u.orders+' зак. · '+u.paid+' с оплатой'));
        const head=node('div',null,'owner-company-unit-head');head.append(title,value);card.append(head);
        const actions=node('div',null,'owner-company-unit-actions');
        const select=node('button','Сводка точки');select.type='button';select.onclick=()=>{scope.value=u.key;render();};actions.append(select);
        if(u.kind==='cafe'&&u.active){
          const details=node('button','Касса и чеки →');details.type='button';details.onclick=()=>openCafe(u.location_id,range);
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
    function render(){
      if(!data)return;
      const {rows,plans,scope:kind,label,expenseLocation}=selectScope();
      const covered=kind==='all'||rows.length>0;
      const values=covered?Object.fromEntries(fields.map(k=>[k,sum(rows,k)])):{};
      root.dataset.companyCoverage=covered?'connected':kind==='expense'?'expense':'planned';
      if(covered){values.net=values.gross-values.refunded;values.bank=values.qr+values.transfer;}
      $('companyScopeLabel').textContent=label;
      $('companyCoverage').textContent=covered?(kind==='all'?'Кафе и UMMA Market · только подключённые источники. Не прибыль.':'Учтённые внешние оплаты выбранного подразделения. Не прибыль.'):kind==='expense'?'Физический склад · учтённые расходы. Отдельный канал продаж не настроен.':'Подразделение ещё не подключено. Финансовые данные отсутствуют.';
      const expenses=kind==='all'?data.expenses:kind==='cafe'?data.expenses.filter(e=>rows.some(u=>u.location_id===e.location_id)):kind==='expense'?data.expenses.filter(e=>e.location_id===expenseLocation):[];
      if(kind==='all'||kind==='expense'||kind==='cafe'&&rows.length){
        values.purchases=sum(expenses,'purchases');values.operating=sum(expenses,'operating');values.expenseOther=sum(expenses,'other');
      }
      $('companyExpenseNote').textContent=kind==='all'?'*Без отменённых. Расходы из существующего журнала по физическим точкам; не прибыль.':kind==='cafe'?'*Без отменённых. Расходы по адресу точки, включая общие расходы, пока без распределения по направлениям.':kind==='expense'?'Расходы из имеющегося журнала склада. Не полная себестоимость.':'*Без отменённых. Расходы по этому направлению пока не распределены отдельно.';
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
      if(lastKey!==key){report.hidden=true;data=undefined;loadedAt=0;status.textContent='Загрузка отчёта…';}
      const request={key};inFlight=request;attemptAt=Date.now();lastKey=key;
      try{
        const result=await api('companyReport',r,'cafe-manager-sales');
        if(inFlight!==request||!visible()||rangeNow().from!==r.from||rangeNow().to!==r.to)return;
        data=validate(result);range=r;loadedAt=Date.now();
        setOptions();render();status.textContent='Обновлено в '+new Intl.DateTimeFormat('ru-RU',{timeZone:zone,hour:'2-digit',minute:'2-digit'}).format(new Date())+' · '+r.from+(r.from!==r.to?' — '+r.to:'');
      }catch(error){
        if(inFlight!==request||!visible())return;
        if([401,403].includes(error.status)){data=undefined;report.hidden=true;loadedAt=0;}
        status.textContent=data?'Не обновлено · последние полученные данные':'Отчёт компании пока недоступен. '+error.message;
      }finally{if(inFlight===request)inFlight=undefined;}
    }
    scope.onchange=render;
    period.onchange=()=>{dates.hidden=period.value!=='custom';if(!dates.hidden){dates.elements.start.value=selectedRange?.from||day(0);dates.elements.end.value=selectedRange?.to||day(0);return;}void refresh(true);};
    dates.onsubmit=e=>{e.preventDefault();const from=dates.elements.start.value,to=dates.elements.end.value;if(!from||!to||from>to||to>day(0)||Date.parse(to)-Date.parse(from)>30*86400000){status.textContent='Выберите период до 31 дня, не позднее сегодня.';return;}selectedRange={from,to};void refresh(true);};
    window.ummaFinanceExpenses?.({api,money,visible,onChanged:()=>void refresh(true)});
    function setSelection(key, rangeChoice) {
      period.value=rangeChoice;
      dates.hidden=true;
      if (data) {
        requestedScope=key;
        setOptions();
        render();
      } else {
        requestedScope=key;
      }
    }
    return {refresh,setSelection};
  };
})();
