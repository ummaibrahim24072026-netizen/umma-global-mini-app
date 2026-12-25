(() => {
  'use strict';
  window.ummaFinanceExpenses=({api,money,visible,onChanged})=>{
    const root=document.getElementById('financeExpenses');
    if(!root)return;
    const el=k=>root.querySelector('[data-finance-'+k+']');
    const location=el('location'),filter=el('filter'),create=el('create'),pay=el('pay'),rateForm=el('rate-form'),status=el('status');
    const today=()=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Ho_Chi_Minh'}).format(new Date());
    filter.elements.from.value=filter.elements.to.value=create.elements.date.value=rateForm.elements.date.value=today();
    const labels={payroll:'Зарплата',rent:'Аренда',utilities:'Коммунальные услуги',electricity:'Электричество',water:'Вода',daily_wage:'Зарплата за день',delivery:'Доставка',maintenance:'Обслуживание',marketing:'Маркетинг',supplies:'Хозяйственные расходы',taxes:'Налоги',bank_fees:'Комиссии',other:'Прочее'};
    const option=(value,label)=>new Option(label,value);
    const notice=text=>status.textContent=text;
    let catalog=false,seq=0,busy=false,selected=null,scope='',rate=null,rateSeq=0,correction=null;
    const request=(action,body={})=>api(action,{from:today(),to:today(),...body},'cafe-manager-sales');
    const reset=()=>{selected=null;pay.hidden=true;pay.reset();};
    const category=()=>{let c=create.elements.category.value,wage=c==='payroll',fixed=wage&&create.elements.wageType.value==='fixed',hourly=wage&&!fixed;el('utility').hidden=c!=='utilities';el('employee').hidden=!wage;el('wage-kind').hidden=!wage;el('timesheet').hidden=!hourly;el('fixed').hidden=!fixed;el('manual').hidden=wage;create.elements.employee.required=wage;for(const field of ['start','end','breakMinutes'])create.elements[field].required=hourly;for(const field of ['fixedAmount','fixedConfirmed'])create.elements[field].required=fixed;for(const field of ['description','amount'])create.elements[field].required=!wage;};
    function minutes(v){if(!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v))return null;const [h,m]=v.split(':').map(Number);return h*60+m;}
    function preview(){
      const v=create.elements,a=minutes(v.start.value),b=minutes(v.end.value),pause=Number(v.breakMinutes.value),night=v.overnight.checked;
      const work=a===null||b===null?0:b-a+(night?1440:0)-pause;
      if(a===null||b===null||a===b||(b<a)!==night||!Number.isInteger(pause)||pause<0||work<=0||work>=1440||!rate){
        el('wage-preview').textContent='Укажите корректное время и действующую ставку.';return;
      }
      const earned=Math.floor((work*rate+30)/60);
      el('wage-preview').textContent=Math.floor(work/60)+' ч '+work%60+' мин · начислено '+money(earned)+' · не оплачено';
    }
    async function loadRate(){
      const n=++rateSeq,v=create.elements,id=v.employee.value,date=v.date.value;
      rate=null;preview();el('rate-status').textContent='Выберите сотрудника и дату.';
      if(!id||!date||!scope||scope!==location.value||!visible())return;
      try{const r=await request('expenseRate',{locationId:scope,expense:{employeeId:id,date}});if(n!==rateSeq||id!==v.employee.value||date!==v.date.value)return;
        rate=Number.isSafeInteger(r.rate)&&r.rate>0?r.rate:null;
        el('rate-status').textContent=rate?'Действующая почасовая ставка: '+money(rate)+'/ч. Фиксированная сумма недоступна.':'Почасовой ставки нет. Выберите фиксированную сумму либо утвердите ставку ниже.';preview();
      }catch(e){if(n===rateSeq)el('rate-status').textContent=e.message;}
    }
    function clearCorrection(){
      correction=null;el('correction').hidden=true;create.elements.category.disabled=false;create.elements.wageType.disabled=false;create.elements.employee.disabled=false;create.elements.date.disabled=false;
      create.elements.reason.required=false;create.elements.correctionConfirmed.required=false;create.elements.reason.value='';create.elements.correctionConfirmed.checked=false;
    }
    el('cancel-correction').onclick=()=>{clearCorrection();create.reset();create.elements.date.value=today();category();void loadRate();};
    for(const key of ['start','end','overnight','breakMinutes'])create.elements[key].oninput=preview;
    create.elements.date.onchange=create.elements.employee.onchange=()=>void loadRate();
    create.elements.wageType.onchange=category;create.elements.category.onchange=()=>{category();if(create.elements.category.value==='payroll')void loadRate();};category();
    async function loadCatalog(){
      if(catalog)return;
      const result=await request('expenseCatalog');
      if(!Array.isArray(result.locations))throw Error('Ошибка списка точек.');
      location.replaceChildren(option('','Выберите точку'),...result.locations.map(r=>option(r.id,r.name)));catalog=true;
    }
    async function load(){
      const id=location.value,from=filter.elements.from.value,to=filter.elements.to.value,n=++seq;
      reset();clearCorrection();rate=null;++rateSeq;el('rate-status').textContent='Выберите сотрудника и дату.';preview();el('content').hidden=true;scope='';
      if(!id)return notice('Выберите физическую точку.');
      if(!from||!to||from>to||to>today()||Date.parse(to)-Date.parse(from)>30*86400000)return notice('Период до 31 дня, не позднее сегодня.');
      notice('Загрузка начислений…');
      try{
        const result=await request('expenseList',{locationId:id,from,to});
        if(n!==seq||!visible()||id!==location.value)return;
        if(!Array.isArray(result.expenses)||!Array.isArray(result.employees))throw Error('Некорректный ответ.');
        create.elements.employee.replaceChildren(option('','Выберите сотрудника'),...result.employees.map(x=>option(x.id,x.name)));
        rateForm.elements.employee.replaceChildren(option('','Выберите сотрудника'),...result.employees.map(x=>option(x.id,x.name)));
        const rows=el('rows');rows.replaceChildren();
        if(!result.expenses.length)rows.textContent='Нет записей. Это не означает отсутствие расходов.';
        for(const x of result.expenses){
          const line=document.createElement('div'),heading=document.createElement('strong'),detail=document.createElement('p');
          heading.textContent=[labels[x.subcategory]||labels[x.category]||x.category,x.description,x.employee,x.date].filter(Boolean).join(' · ');
          detail.textContent='Начислено '+money(x.amount)+' · отражено выплат '+money(x.paid)+(x.paymentMismatch?' · требуется сверка':'');
          line.append(heading,detail);
          if(x.wageType==='fixed'||(x.hourlyRate&&x.workMinutes!=null)){
            const hours=document.createElement('p');hours.textContent=(x.wageType==='fixed'?'Фиксированная сумма':Math.floor(x.workMinutes/60)+' ч '+x.workMinutes%60+' мин · '+money(x.hourlyRate)+'/ч')+' · остаток '+money(Number(x.amount)-Number(x.paid));line.append(hours);
            if(!x.paymentMismatch&&Number(x.paid)===0){
              const edit=document.createElement('button');edit.type='button';edit.textContent=x.wageType==='fixed'?'Исправить сумму':'Исправить табель';
              edit.onclick=()=>{if(busy||scope!==id)return;clearCorrection();correction={id:x.id,revision:x.revision};const v=create.elements;v.category.value='payroll';v.wageType.value=x.wageType==='fixed'?'fixed':'hourly';category();v.employee.value=x.employeeId;v.date.value=x.date;v.start.value=x.start||'';v.end.value=x.end||'';v.breakMinutes.value=x.breakMinutes??0;v.overnight.checked=!!x.overnight;v.fixedAmount.value=x.amount;v.fixedConfirmed.checked=false;
                v.category.disabled=v.wageType.disabled=v.employee.disabled=v.date.disabled=true;el('correction').hidden=false;v.reason.required=v.correctionConfirmed.required=true;void loadRate();};line.append(edit);
            }
          }
          if(!x.paymentMismatch&&Number(x.amount)>Number(x.paid)){
            const btn=document.createElement('button');btn.type='button';btn.textContent='Отразить выплату';
            btn.onclick=()=>{if(busy||scope!==id)return;reset();selected={id:x.id,location:id};pay.hidden=false;pay.elements.amount.max=String(Number(x.amount)-Number(x.paid));pay.elements.amount.value=pay.elements.amount.max;el('paying').textContent=heading.textContent;};
            line.append(btn);
          }
          rows.append(line);
        }
        scope=id;el('content').hidden=false;notice('Начисления за выбранный период.');
      }catch(error){if(n===seq)notice('Не удалось загрузить начисления. '+error.message);}
    }
    root.ontoggle=async()=>{if(root.open&&visible()){try{await loadCatalog();await load();}catch(e){notice(e.message);}}};
    location.onchange=()=>{if(!busy)void load();};
    filter.onsubmit=e=>{e.preventDefault();if(!busy)void load();};
    // Opaque persistent retry identifier: no salary, employee name, or description stored on device.
    async function retryKey(action,id,payload){
      const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([action,id,payload])));
      const hash=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
      const slot='umma.expense.retry.'+action;
      const old=JSON.parse(sessionStorage.getItem(slot)||'null');
      if(old&&old.hash!==hash)throw Error('Предыдущая операция не подтверждена. Повторите её с прежними данными; не создавайте дубликат.');
      const key=old?.key||crypto.randomUUID();
      sessionStorage.setItem(slot,JSON.stringify({hash,key}));
      return {slot,key};
    }
    async function mutate(action,payload){
      if(busy||!scope||scope!==location.value||!visible())return false;
      const id=scope;busy=true;location.disabled=true;
      const controls=[...root.querySelectorAll('button,input,select')].filter(x=>x!==location&&!x.disabled);
      controls.forEach(x=>x.disabled=true);
      let token;
      try{
        token=await retryKey(action,id,payload);
        await request(action,{locationId:id,expense:{...payload,requestId:token.key}});
        sessionStorage.removeItem(token.slot);
        notice('Запись сохранена.');onChanged();return true;
      }catch(e){
        if(token&&[400,401,403,409].includes(e.status))sessionStorage.removeItem(token.slot);
        notice('Запись не подтверждена. '+e.message);return false;
      }finally{busy=false;location.disabled=false;controls.forEach(x=>x.disabled=false);}
    }
    create.onsubmit=async e=>{
      e.preventDefault();const v=create.elements,c=v.category.value;
      let action='expenseCreate',payload={date:v.date.value,category:c,subcategory:c==='utilities'?v.utility.value:null,employeeId:null,description:v.description.value,amount:Number(v.amount.value),reference:v.reference.value,notes:v.notes.value};
      if(c==='payroll'){
        const fixed=v.wageType.value==='fixed';
        action=fixed?(correction?'expenseFixedWageCorrect':'expenseFixedWageCreate'):(correction?'expenseWageCorrect':'expenseWageCreate');
        payload=fixed?{employeeId:v.employee.value,date:v.date.value,amount:Number(v.fixedAmount.value),confirmed:v.fixedConfirmed.checked}:{employeeId:v.employee.value,date:v.date.value,start:v.start.value,end:v.end.value,breakMinutes:Number(v.breakMinutes.value),overnight:v.overnight.checked};
        if(correction)Object.assign(payload,{expenseId:correction.id,revision:correction.revision,reason:v.reason.value,confirmed:v.correctionConfirmed.checked&&(!fixed||v.fixedConfirmed.checked)});
      }
      if(await mutate(action,payload)){clearCorrection();
        create.reset();create.elements.date.value=today();category();await load();
      }
    };
    rateForm.onsubmit=async e=>{e.preventDefault();const v=rateForm.elements;if(!v.confirmed.checked)return;
      if(await mutate('expenseRateSet',{employeeId:v.employee.value,date:v.date.value,rate:Number(v.rate.value),confirmed:true})){rateForm.reset();v.date.value=today();await loadRate();notice('Ставка утверждена.');}
    };
    pay.onsubmit=async e=>{
      e.preventDefault();if(!selected||selected.location!==scope)return;
      const v=pay.elements;
      if(await mutate('expensePay',{expenseId:selected.id,amount:Number(v.amount.value),method:v.method.value,reference:v.reference.value,actuallyPaid:v.confirmed.checked}))await load();
    };
  };
})();
