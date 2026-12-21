(() => {
  "use strict";
  const root=document.getElementById("webOwnerManager");
  const api="https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-owner-manager";
  const operations={purchase:"Поступление",transfer:"Перемещение",production:"Выпуск партии",count:"Инвентаризация",
    waste:"Списание",return:"Возврат",recipe:"Утвердить техкарту",mode:"Режим учёта",item:"Складская позиция",reorder:"Настроить закупку"};
  const units={kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порций"};
  const areas={main:"Основной склад",kitchen:"Кухня"};
  const tabs={ingredients:"Ингредиенты",purchases:"Закупки",finished:"Готовая продукция",batches:"Производство",recipes:"Техкарты",suppliers:"Поставщики",journal:"История"};
  const formatNumber=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:6});
  const colors={positive:"owner-more",negative:"owner-less"};
  const displayQty=(qty,unit)=>formatNumber.format(Number(qty))+" "+(units[unit] || unit || "");
  const vnd=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"VND"});
  const formatDate=new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
  let cafe,data,info,editor,stats,pendingPanel,pending,recording,busy=false,question="",transcript="",supplierData=null,activeTab="ingredients",query="",journalType="other",selectedDay="",nav,lastBatch;
  const purchaseFilters={supplier:"all",query:"",day:"",days:30};
  let historyDays=30, loadedDay="", loadedDays=0;
  const warehousePeriods={"7":"7 дней","14":"14 дней","30":"30 дней","90":"90 дней"};
  const catalog=id=>data?.stock.find(s=>s.id===id);
  const product=id=>catalog(id)?.name_ru || "Позиция";
  const quantity=(qty,id)=>displayQty(qty,catalog(id)?.base_unit);
  const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Ho_Chi_Minh"}).format(new Date());
  function el(tag,text,props={}) {
    const node=Object.assign(document.createElement(tag),props);
    if (text!=null) node.textContent=text;
    return node;
  }
  function btn(text,onclick,primary=false) {return el("button",text,{type:"button",onclick,className:primary ? "owner-primary" : ""});}
  function field(name,input) {const label=el("label",name);label.append(input);return label;}
  function select(options,value,placeholder) {
    const select=el("select");
    if (placeholder) select.append(el("option",placeholder,{value:""}));
    for (const [id,name] of Object.entries(options)) select.append(el("option",name,{value:id}));
    if (value!==undefined && value!==null) select.value=value;
    return select;
  }
  function number(value,step="any") {return el("input",null,{type:"number",min:"0",step,value:value??"",inputMode:step==="1" ? "numeric" : "decimal"});}
  function status(text,error=false) {info.textContent=text;info.dataset.error=String(error);}
  async function run(task,working="Загрузка…") {
    if (busy) return;
    busy=true;
    root.setAttribute("aria-busy","true");
    status(working);
    try {await task();} catch(error) {status(error.message,true);}
    finally {busy=false;root.setAttribute("aria-busy","false");}
  }
  class ValidationError extends Error {}
  async function request(action,extra={},file) {
    const headers={"x-umma-staff":window.ummaStaffAuth.credential()};
    const fields={action,locationId:cafe,...extra};
    let body;
    if (file) {
      body=new FormData();
      for (const [key,value] of Object.entries(fields)) body.set(key,value);
      body.set("file",file,"attachment");
    } else {headers["content-type"]="application/json";body=JSON.stringify(fields);}
    const response=await fetch(api,{method:"POST",headers,body,cache:"no-store",signal:AbortSignal.timeout(80000)});
    if (response.ok && action==="original") return response.blob();
    const result=await response.json();
    if (!response.ok || !result.ok) {
      const Failure=response.status>=400 && response.status<500 ? ValidationError : Error;
      throw new Failure(result.error || "Сервис временно недоступен");
    }
    return result;
  }
  function pendingKey(){return "umma:owner:pending:"+window.ummaStaffAuth.actorId()+":"+cafe;}
  function showPending(){
    pendingPanel.replaceChildren();
    if(pending) pendingPanel.append(btn("Проверить и повторить проведение",()=>run(()=>post(pending)),true));
  }
  function save(value){
    pending=value;
    try {if(value) sessionStorage.setItem(pendingKey(),JSON.stringify(value));else sessionStorage.removeItem(pendingKey());} catch {}
    showPending();
  }
  async function post(value){
    if(pending && pending.key!==value.key) throw Error("Сначала проверьте предыдущую операцию");
    save(value);
    let result;
    try {result=await request("post",{...value,confirmed:true});}
    catch(error){if(error instanceof ValidationError) save(null);throw error;}
    save(null);
    editor.replaceChildren();
    if(result.data.kind==="production"){
      activeTab="batches";lastBatch=result.data.id;selectedDay=result.data.date || "";
    }
    if(result.data.kind==="recipe") activeTab="recipes";
    if(result.data.kind==="purchase" && activeTab==="purchases"){
      purchaseFilters.day=value.payload.date || "";
      purchaseFilters.supplier="all";purchaseFilters.query="";
    }
    const saved=operations[result.data.kind]+" · сохранено"+(result.data.total==null ? "" : " · "+vnd.format(result.data.total));
    try{await refresh();status(saved);}
    catch(error){status(saved+". Остатки ещё не обновились. "+error.message,true);}
  }
  function details(title,rows){
    const panel=el("details");
    panel.append(el("summary",title));
    if (!rows.length) {panel.append(el("p","Пока нет данных"));return panel;}
    const list=el("ul");
    for (const row of rows) {const li=el("li");li.append(row);list.append(li);}
    panel.append(list);
    return panel;
  }
  async function original(hash){
    return run(async()=>{
      const document=await request("original",{hash});
      const suffix={"application/pdf":"pdf","image/jpeg":"jpg","image/png":"png","image/webp":"webp"}[document.type] || "bin";
      const href=URL.createObjectURL(document);
      el("a",null,{href,download:"invoice."+suffix}).click();
      setTimeout(()=>URL.revokeObjectURL(href),30000);
      status("Оригинал загружен");
    });
  }
  const finished=item=>["finished_good","semi_finished"].includes(item.item_type);
  const normalize=value=>String(value ?? "").trim().toLocaleLowerCase("ru").replaceAll("ё","е");
  const dayLabel=day=>day ? day.split("-").reverse().join(".") : "";
  const signed=(value,id)=>value===0 ? "0" : (value>0 ? "+" : "−")+quantity(Math.abs(value),id);
  const byItem=rows=>new Map((rows || []).map(row=>[row.itemId,Number(row.quantity)]));
  const roundQty=value=>Math.round(value*1e9)/1e9;
  function calc(quantity,from,to){
    if (from===to) return Number(quantity);
    const scales={kg:1000,g:1,l:1000,ml:1};
    const groups={kg:"mass",g:"mass",l:"volume",ml:"volume"};
    return groups[from] && groups[from]===groups[to] ? Number(quantity)*scales[from]/scales[to] : NaN;
  }
  function table(headers,rows){
    const wrapper=el("div",null,{className:"owner-table-wrap"});
    const grid=el("table",null,{className:"owner-table"});
    const head=grid.createTHead().insertRow();
    for(const title of headers) head.append(el("th",title,{scope:"col"}));
    const body=grid.createTBody();
    for(const row of rows){
      const tr=body.insertRow();
      for(const [index,value] of row.entries()){
        const cell=tr.insertCell();
        cell.dataset.label=headers[index];
        cell.append(value);
      }
    }
    wrapper.append(grid);
    return wrapper;
  }
  function openManual(kind,extra={}){
    open({kind,source:"manual",lines:[{}],mode:data.mode,...extra});
  }
  const openingCopy={
    ru:{
      title:"Сверка начальных остатков",load:"Проверить остатки",loading:"Сверяем остатки…",empty:"Нет остатков для сверки",
      headers:["Позиция","Источник","Остаток","Резерв","Стоимость за ед.","Состояние"],
      counts:["К переносу после сверки","Из них без оценки","Требуют проверки"],
      sources:["Основной склад","Кухня","Готовые порции"],
      states:["Кандидат","Количество не подтверждено","Расхождение","Неактивная позиция","Сверить с меню","Нет карточки склада"],
      unvalued:"Без оценки",unverified:" · предварительно",units:{kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порций"},
      draft:["Сохранить черновик сверки","Черновик","Стоимость за единицу, ₫","Основание оценки",
        "Текущая оценка","Подтверждённая","Расчётная","Без оценки","Остатки изменились с последнего черновика. Проверьте оценки заново."],
      trial:["Тестовые партии","Открыть тестовые партии из черновика","Партий","Без оценки","Строк на сверке",
        "Тестовые партии не участвуют в заказах и финансовой сводке."],
    },
    vi:{
      title:"Đối chiếu tồn kho đầu kỳ",load:"Kiểm tra tồn kho",loading:"Đang đối chiếu tồn kho…",empty:"Không có tồn kho để đối chiếu",
      headers:["Mặt hàng","Nguồn","Tồn kho","Đã giữ","Giá vốn đơn vị","Trạng thái"],
      counts:["Có thể chuyển sau đối chiếu","Chưa định giá trong số này","Cần kiểm tra"],
      sources:["Kho chính","Bếp","Món đã chế biến"],
      states:["Có thể chuyển","Chưa xác nhận số lượng","Chênh lệch","Đã ngừng sử dụng","Đối chiếu với thực đơn","Thiếu mã hàng kho"],
      unvalued:"Chưa định giá",unverified:" · tạm tính",units:{kg:"kg",g:"g",l:"l",ml:"ml",pcs:"cái",portion:"suất"},
      draft:["Lưu bản nháp đối chiếu","Bản nháp","Giá vốn đơn vị, ₫","Cơ sở định giá",
        "Giá hiện tại","Đã xác nhận","Ước tính","Chưa định giá","Tồn kho đã thay đổi kể từ bản nháp trước. Hãy kiểm tra lại giá vốn."],
      trial:["Lô hàng thử nghiệm","Mở lô thử nghiệm từ bản nháp","Số lô","Chưa định giá","Dòng cần đối chiếu",
        "Lô thử nghiệm không tham gia đơn hàng hoặc báo cáo tài chính."],
    },
    en:{
      title:"Opening stock review",load:"Review stock",loading:"Checking stock…",empty:"No stock to review",
      headers:["Item","Source","On hand","Reserved","Unit cost","Status"],
      counts:["Eligible after review","Of these, unvalued","Need review"],
      sources:["Main warehouse","Kitchen","Ready portions"],
      states:["Candidate","Quantity unconfirmed","Balance discrepancy","Inactive item","Reconcile with menu","Stock record missing"],
      unvalued:"Unvalued",unverified:" · provisional",units:{kg:"kg",g:"g",l:"L",ml:"mL",pcs:"pcs",portion:"portions"},
      draft:["Save review draft","Draft","Unit cost, ₫","Basis for valuation",
        "Current valuation","Confirmed","Estimated","Unvalued","Stock changed since the last draft. Review the valuations again."],
      trial:["Trial batches","Open trial batches from draft","Batches","Unvalued","Rows to review",
        "Trial batches are excluded from orders and financial reports."],
    },
  };
  function openingReviewPanel(){
    const language=(window.ummaI18n?.language || document.documentElement.lang).split("-")[0];
    const copy=openingCopy[language] || openingCopy.ru;
    const locales={ru:"ru-RU",vi:"vi-VN",en:"en-GB"};
    const locale=locales[language] || locales.ru;
    const amount=new Intl.NumberFormat(locale,{maximumFractionDigits:4});
    const time=new Intl.DateTimeFormat(locale,{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
    const sourceLabels=new Map(["warehouse","kitchen","ready_menu"].map((key,index)=>[key,copy.sources[index]]));
    const stateLabels=new Map(["candidate","quantity_unconfirmed","invalid_balance","inactive_item","linked_accounting_balance","stock_item_missing"]
      .map((key,index)=>[key,copy.states[index]]));
    const panel=el("section",null,{className:"owner-card"});
    const report=el("div");
    function showQty(value,unit){
      return value==null ? "—" : amount.format(value)+" "+(copy.units[unit] || unit);
    }
    const load=btn(copy.load,()=>run(async()=>{
      report.replaceChildren();
      const [{data:review},{data:trial}]=await Promise.all([request("opening_draft"),request("opening_trial")]);
      const counts=[review.candidateCount,review.unvaluedCount,review.reviewCount];
      const [saveLabel,draftLabel,costLabel,noteLabel,currentLabel,confirmedLabel,estimatedLabel,unvaluedLabel,staleLabel]=copy.draft;
      const previous=new Map(review.saved?.fingerprint===review.fingerprint
        ? review.saved.estimates.map(estimate=>[estimate.source+":"+estimate.itemId,estimate]) : []);
      const fields=[];
      const version=el("p");
      let revision=review.saved?.revision || 0;
      let pendingSave;
      const [trialTitle,trialAction,batchesLabel,missingLabel,excludedLabel,trialNote]=copy.trial;
      const trialPanel=el("section");
      const activate=btn(trialAction,()=>run(async()=>{
        const {data:opened}=await request("opening_trial_start",{revision});
        showTrial(opened);
        status("");
      },copy.loading));
      let activeTrial;
      function showTrial(opened){
        activeTrial=opened;
        trialPanel.replaceChildren(el("h3",trialTitle),el("p",trialNote));
        if(opened){
          const labels={confirmed:confirmedLabel,estimated:estimatedLabel,unvalued:unvaluedLabel};
          const entries=el("details");
          entries.append(el("summary",batchesLabel+" "+amount.format(opened.batchCount)+" · "+
            missingLabel+" "+amount.format(opened.unvaluedCount)+" · "+excludedLabel+" "+amount.format(opened.excludedCount)),
            table(copy.headers,opened.batches.map(row=>[
              row["name_"+language] || row.name_ru,sourceLabels.get(row.source) || row.source,
              showQty(row.quantity,row.unit),showQty(row.reserved,row.unit),
              row.unitCostVnd==null ? copy.unvalued : amount.format(row.unitCostVnd)+" ₫",labels[row.costStatus],
            ])));
          trialPanel.append(el("p",draftLabel+" №"+opened.revision+" · "+time.format(new Date(opened.openedAt))),entries);
        }
        if(revision>0 && opened?.revision!==revision) trialPanel.append(activate);
      }
      function showRevision(saved){
        version.textContent=draftLabel+" №"+saved.revision+" · "+time.format(new Date(saved.savedAt));
      }
      function costCell(row){
        const label=row.unit_cost_vnd==null ? copy.unvalued : amount.format(row.unit_cost_vnd)+" ₫"+copy.unverified;
        if(row.opening_status!=="candidate") return label;
        const estimate=previous.get(row.source+":"+row.stock_item_id);
        const valuation=select({current:currentLabel,estimated:estimatedLabel,confirmed:confirmedLabel,unvalued:unvaluedLabel},estimate?.status || "current");
        const cost=number(estimate?.cost,"0.0001");
        const note=el("input",null,{maxLength:500,value:estimate?.note || ""});
        function sync(){
          cost.disabled=!["estimated","confirmed"].includes(valuation.value);
          cost.required=!cost.disabled;
          note.disabled=cost.disabled;
          note.required=valuation.value==="confirmed";
        }
        valuation.onchange=sync;
        sync();
        const cell=el("div");
        cell.append(el("p",label),field(copy.headers[4],valuation),field(costLabel,cost),field(noteLabel,note));
        fields.push({row,valuation,cost,note});
        return cell;
      }
      report.append(el("p",time.format(new Date(review.asOf))),
        el("p",copy.counts.map((label,index)=>label+" "+amount.format(counts[index])).join(" · ")));
      showTrial(trial);
      report.append(trialPanel);
      if(review.saved){
        showRevision(review.saved);
        report.append(version);
        if(review.saved.fingerprint!==review.fingerprint) report.append(el("p",staleLabel));
      }else report.append(version);
      const form=el("form");
      form.append(review.rows.length ? table(copy.headers,review.rows.map(row=>[
        row["name_"+language] || row.name_ru,sourceLabels.get(row.source) || row.source,
        showQty(row.quantity,row.base_unit),showQty(row.reserved,row.base_unit),
        costCell(row),
        stateLabels.get(row.opening_status) || row.opening_status,
      ])) : el("p",copy.empty));
      if(fields.length) form.append(el("button",saveLabel,{type:"submit",className:"owner-primary"}));
      form.onsubmit=event=>{
        event.preventDefault();
        run(async()=>{
          const estimates=fields.filter(({valuation})=>valuation.value!=="current").map(({row,valuation,cost,note})=>({
            itemId:row.stock_item_id,source:row.source,status:valuation.value,
            cost:cost.disabled ? null : cost.value,note:note.disabled ? "" : note.value.trim(),
          }));
          const payload={revision,fingerprint:review.fingerprint,estimates};
          const serialized=JSON.stringify(payload);
          if(pendingSave?.serialized!==serialized) pendingSave={serialized,key:window.crypto.randomUUID()};
          const {data:saved}=await request("opening_draft_save",{...payload,key:pendingSave.key});
          revision=saved.revision;
          pendingSave=null;
          showRevision(saved);
          showTrial(activeTrial);
          status("");
        },copy.loading);
      };
      report.append(form);
      status("");
    },copy.loading));
    panel.append(el("h2",copy.title),load,report);
    return panel;
  }
  function stockPanel(){
    const isFinished=activeTab==="finished";
    const box=el("section",null,{className:"owner-card"});
    const items=data.stock.filter(item=>finished(item)===isFinished);
    const actions=el("div",null,{className:"owner-actions"});
    if(isFinished) actions.append(btn("Записать выпуск",()=>openManual("production",{inputArea:"main",inputs:[]}),true));
    else if(data.role!=="kitchen") actions.append(btn(operations.purchase,()=>openManual("purchase"),true));
    if(data.role==="owner") actions.append(btn(isFinished ? "Добавить продукцию" : "Добавить ингредиент",
      ()=>openManual("item",{itemType:isFinished ? "finished_good" : "raw_material"})));
    const more=el("details");
    const tools=el("div",null,{className:"owner-actions"});
    for(const kind of (data.role==="kitchen" ? ["transfer","waste","return"] : ["count","transfer","waste","return"])){
      tools.append(btn(operations[kind],()=>openManual(kind)));
    }
    more.append(el("summary","Операции с остатками"),tools);
    const search=el("input",null,{type:"search",value:query,placeholder:isFinished ? "Например, лепёшка" : "Например, мука",autocomplete:"off"});
    const results=el("div");
    const itemCost=item=>{
      const main=Number(item.quantity),kitchen=Number(item.kitchen);
      if((main>0 && item.unit_cost==null)||(kitchen>0 && item.kitchen_cost==null)) return null;
      return main*Number(item.unit_cost ?? 0)+kitchen*Number(item.kitchen_cost ?? 0);
    };
    const estimated=items.reduce((value,item)=>value+Number(item.quantity)*Number(item.unit_cost ?? 0)+Number(item.kitchen)*Number(item.kitchen_cost ?? 0),0);
    const unknown=items.filter(item=>itemCost(item)==null).length;
    function renderRows(){
      const found=items.filter(item=>[item.name_ru,item.name_vi,item.name_en].some(name=>normalize(name).includes(normalize(query))));
      const priced=data.role!=="kitchen";
      const headers=["Позиция","Всего","Склад / кухня",...(priced?[isFinished ? "Себестоимость за ед." : "Средняя закупочная цена","Стоимость остатка"]:[])];
      results.replaceChildren(found.length ? table(headers,found.map(item=>{
        const unit=units[item.base_unit] || item.base_unit;
        const mainPrice=item.unit_cost;
        const kitchenPrice=item.kitchen_cost;
        const bothPriced=mainPrice!=null && kitchenPrice!=null && Number(mainPrice)!==Number(kitchenPrice) && Number(item.kitchen)>0;
        const price=bothPriced ? vnd.format(mainPrice)+" склад / "+vnd.format(kitchenPrice)+" кухня"
          : mainPrice!=null || kitchenPrice!=null ? vnd.format(mainPrice ?? kitchenPrice)+" / "+unit : "Без цены";
        const total=itemCost(item);
        return [el("strong",item.name_ru),quantity(Number(item.quantity)+Number(item.kitchen),item.id),
          quantity(item.quantity,item.id)+" / "+quantity(item.kitchen,item.id),
          ...(priced?[price,total==null ? "Цена неполная" : vnd.format(total)]:[])];
      })) : el("p",query ? "По запросу ничего не найдено." : "Позиций пока нет."));
    }
    search.oninput=()=>{query=search.value;renderRows();};
    if(data.role!=="kitchen"){
      const heading=el("div",null,{className:"owner-valuation"});
      heading.append(el("span",isFinished ? "Стоимость продукции по себестоимости" : "Стоимость запасов по закупочным ценам"),
        el("strong",vnd.format(estimated)));
      if(unknown) heading.append(el("small","Учтена оценённая часть · позиций без полной цены: "+unknown));
      box.append(heading);
    }
    box.append(actions,more,field("Поиск позиции",search),results);
    renderRows();
    return box;
  }
  function comparison(result){
    const standard=result.standard;
    const measured=result.usageBasis==="actual";
    const actual=byItem(result.rows);
    const expected=byItem(standard?.rows);
    const ids=[...new Set([...expected.keys(),...actual.keys()])];
    return ids.map(id=>{
      const fact=actual.get(id) || 0;
      const norm=standard ? roundQty((expected.get(id) || 0)*result.yield/standard.yield) : null;
      const delta=norm!=null && measured ? roundQty(fact-norm) : null;
      return [product(id),measured ? quantity(fact,id) : actual.has(id) ? quantity(fact,id) : "—",
        norm==null ? "—" : quantity(norm,id),delta==null ? "—" :
          el("span",signed(delta,id),{className:delta>0 ? colors.positive : delta<0 ? colors.negative : ""}),
        measured ? quantity(roundQty(fact/result.yield),id) : "—"];
    });
  }
  function yieldByStandard(result){
    if(!result.standard || result.usageBasis!=="actual") return null;
    const actual=byItem(result.rows);
    const comparisons=result.standard.rows.flatMap(r=>{
      if(!actual.has(r.itemId) || !(r.quantity>0)) return [];
      const theoretical=actual.get(r.itemId)*result.standard.yield/r.quantity;
      return [product(r.itemId)+" · выход по норме "+quantity(theoretical,result.outputId)+
        " · отклонение "+signed(roundQty(result.yield-theoretical),result.outputId)];
    });
    return comparisons.length ? details("Выход по норме для каждого ингредиента",comparisons) : null;
  }
  function batchCard(batch){
    const r=batch.result;
    const box=el("details",null,{className:"owner-batch",open:batch.id===lastBatch});
    box.append(el("summary",dayLabel(batch.date)+" · "+product(r.outputId)+" · "+quantity(r.yield,r.outputId)));
    if(r.openingBalance!=null) box.append(el("p","До выпуска "+quantity(r.openingBalance,r.outputId)+
      " · добавлено "+quantity(r.yield,r.outputId)+" · после выпуска "+quantity(r.closingBalance,r.outputId)));
    if(r.plannedYield!=null) box.append(el("p","План "+quantity(r.plannedYield,r.outputId)+" · отклонение "+signed(roundQty(r.yield-r.plannedYield),r.outputId)));
    if(r.total!=null) box.append(el("p","Себестоимость "+vnd.format(r.total)+" · "+vnd.format(r.total/r.yield)+" за единицу"));
    if(r.standard) box.append(el("p","Техкарта версии "+r.standard.version+" · норма пересчитана на фактический выпуск"));
    else if(r.usageBasis==="actual") box.append(el("p","Состав этой партии рассчитан по фактическому расходу."));
    if(r.usageBasis==="unknown") box.append(el("p","Расход этой партии не указан."));
    const rows=comparison(r);
    if(rows.length) box.append(table(["Ингредиент","Расход партии","Норма на выпуск","Отклонение","На единицу"],rows));
    const estimatedYield=yieldByStandard(r);
    if(estimatedYield) box.append(estimatedYield);
    if(data.role==="owner" && (r.usageBasis==="actual" || (!r.usedRecipe && !r.usageBasis)) && r.rows?.length &&
      catalog(r.outputId) && r.rows.every(x=>catalog(x.itemId))){
      box.append(btn("Взять партию за основу техкарты",()=>openManual("recipe",{
        lines:[{itemId:r.outputId,quantity:r.yield}],inputs:r.rows.map(({itemId,quantity})=>({itemId,quantity}))
      })));
    }
    return box;
  }
  function recipePanel(){
    const box=el("section",null,{className:"owner-card"});
    if(data.role==="owner") box.append(btn("Задать техкарту вручную",()=>openManual("recipe"),true));
    const standards=data.standards || [];
    if(!standards.length) box.append(el("p","Техкарт пока нет. Можно задать состав вручную или взять за основу фактическую партию из раздела «Производство»."));
    const seen=new Set();
    for(const r of standards){
      const card=el("details",null,{className:"owner-batch"});
      card.append(el("summary",product(r.output_id)+" · версия "+r.version+(seen.has(r.output_id) ? "" : " · действующая")));
      seen.add(r.output_id);
      card.append(el("p","Выход "+quantity(r.yield,r.output_id)+" · утверждена "+formatDate.format(new Date(r.approved_at))),
        table(["Ингредиент","На весь выход","На единицу"],r.rows.map(i=>[product(i.itemId),quantity(i.quantity,i.itemId),quantity(i.quantity/r.yield,i.itemId)])));
      if(data.role==="owner" && catalog(r.output_id) && r.rows.every(i=>catalog(i.itemId))){
        card.append(btn("Создать новую версию",()=>openManual("recipe",{lines:[{itemId:r.output_id,quantity:r.yield}],inputs:r.rows})));
      }
      box.append(card);
    }
    return box;
  }
  const missingSupplier="Поставщик не указан";
  const supplierName=receipt=>receipt.supplier?.trim() || "";
  const purchaseSearchKey=value=>normalize(value).normalize("NFD").replace(/\p{Diacritic}/gu,"").replaceAll("đ","d");

  function receiptCard(receipt, rows, hash){
    const card=el("details",null,{className:"owner-receipt"});
    const heading=el("summary");
    const identity=el("span",null,{className:"owner-receipt-identity"});
    identity.append(el("strong",supplierName(receipt) || missingSupplier),
      el("time",dayLabel(receipt.date),{dateTime:receipt.date}));
    if(receipt.number) identity.append(el("small","Накладная № "+receipt.number));
    const amount=el("span",null,{className:"owner-receipt-amount"});
    amount.append(el("strong",vnd.format(receipt.total)),el("small","Позиций: "+rows.length));
    const preview=el("span",null,{className:"owner-receipt-preview"});
    rows.slice(0,3).forEach(row=>preview.append(el("span",row.name+" · "+displayQty(row.quantity,row.unit))));
    if(rows.length>3) preview.append(el("span","Ещё "+(rows.length-3)));
    if(!rows.length) preview.textContent="Состав не указан";
    heading.append(identity,amount,preview);
    card.append(heading);
    if(rows.length){
      card.append(table(["Товар","Количество","Цена за ед.","Сумма"],rows.map(row=>{
        const name=el("span",row.name,{className:"owner-receipt-item"});
        if(row.nameVi) name.append(el("small",row.nameVi,{lang:"vi"}));
        return [name,displayQty(row.quantity,row.unit),vnd.format(row.cost),vnd.format(row.subtotal)];
      })));
    }
    if(hash) card.append(btn("Скачать оригинал накладной",()=>original(hash)));
    return card;
  }

  function purchasesPanel(){
    const box=el("section",null,{className:"owner-card owner-purchases"});
    const header=el("div",null,{className:"owner-purchases-header"});
    header.append(el("h2","Закупки"),btn("Оформить приход",()=>openManual("purchase"),true));
    box.append(header);
    const stockById=new Map(data.stock.map(item=>[item.id,item]));
    const hashes=new Map((data.history || []).filter(row=>row.hash).map(row=>[row.result?.purchaseId,row.hash]));
    const receipts=(data.receipts || []).filter(row=>!purchaseFilters.day || row.date===purchaseFilters.day).map(receipt=>{
      const rows=(receipt.rows || []).map(row=>{
        const item=stockById.get(row.itemId);
        return {...row,nameVi:item?.name_vi===row.name ? "" : item?.name_vi,nameEn:item?.name_en};
      });
      const supplier=supplierName(receipt);
      return {receipt,rows,supplier,search:purchaseSearchKey([
        supplier,receipt.number,...rows.flatMap(row=>[row.name,row.nameVi,row.nameEn]),
      ].filter(Boolean).join(" "))};
    });
    const period=select(warehousePeriods,String(purchaseFilters.days));
    const date=el("input",null,{type:"date",value:purchaseFilters.day,max:today()});
    const names=new Set(receipts.map(row=>row.supplier));
    if(purchaseFilters.supplier!=="all") names.add(purchaseFilters.supplier.slice("supplier:".length));
    const supplier=el("select");
    supplier.append(el("option","Все поставщики",{value:"all"}));
    for(const name of [...names].sort((a,b)=>a.localeCompare(b,"ru"))){
      supplier.append(el("option",name || missingSupplier,{value:"supplier:"+name}));
    }
    supplier.value=purchaseFilters.supplier;
    const search=el("input",null,{type:"search",value:purchaseFilters.query,placeholder:"Товар или № накладной",autocomplete:"off"});
    const filters=el("div",null,{className:"owner-purchase-filters"});
    filters.append(field("Поиск",search),field("Поставщик",supplier),field("Период",period),field("Точная дата",date));
    const reset=btn("Сбросить фильтры",()=>{
      if(busy) return;
      purchaseFilters.supplier="all";purchaseFilters.query="";
      search.value="";supplier.value="all";show();
      if(purchaseFilters.day || purchaseFilters.days!==30) changeDate("",30);
    });
    const total=el("p",null,{className:"owner-purchase-total"});
    total.setAttribute("role","status");
    const list=el("div",null,{className:"owner-receipts"});
    const more=btn("Показать ещё",()=>appendPage());
    box.append(filters,reset,total,list,more);
    let matches=[],shown=0;
    function appendPage(){
      const page=matches.slice(shown,shown+20);
      for(const {receipt,rows} of page) list.append(receiptCard(receipt,rows,receipt.hash || hashes.get(receipt.id)));
      shown+=page.length;
      more.hidden=shown>=matches.length;
    }
    function show(){
      const terms=purchaseSearchKey(search.value).split(/\s+/).filter(Boolean);
      reset.hidden=!terms.length && supplier.value==="all" && !purchaseFilters.day && purchaseFilters.days===30;
      matches=receipts.filter(row=>(supplier.value==="all" || "supplier:"+row.supplier===supplier.value) &&
        terms.every(term=>row.search.includes(term)));
      const amount=matches.reduce((sum,row)=>sum+Number(row.receipt.total),0);
      total.textContent="Поступлений: "+matches.length+" · На сумму "+vnd.format(amount);
      list.replaceChildren();
      shown=0;
      if(!matches.length) list.append(el("p",receipts.length
        ? "По этим фильтрам закупок не найдено."
        : "За выбранные даты поступлений нет."));
      appendPage();
    }
    function changeDate(day,days){
      date.value=purchaseFilters.day;
      period.value=String(purchaseFilters.days);
      if(busy || (day===purchaseFilters.day && days===purchaseFilters.days)) return;
      run(async()=>{await refresh(days,day);status("");});
    }
    period.onchange=()=>changeDate("",Number(period.value));
    date.onchange=()=>changeDate(date.value,purchaseFilters.days);
    search.oninput=()=>{purchaseFilters.query=search.value;show();};
    supplier.onchange=()=>{
      purchaseFilters.supplier=supplier.value;
      show();
    };
    show();
    return box;
  }

  function historyPanel(batchesOnly=false){
    const box=el("section",null,{className:"owner-card"});
    if(batchesOnly) box.append(btn("Записать выпуск",()=>openManual("production",{inputArea:"main",inputs:[]}),true));
    const range=select(warehousePeriods,String(data.days));
    const date=el("input",null,{type:"date",value:selectedDay,max:today()});
    const tools=el("div",null,{className:"owner-actions"});
    const type=batchesOnly || data.role==="kitchen" ? null : select({other:"Другие операции",batches:"Производство"},journalType);
    if(type) tools.append(field("Операции",type));
    function changeHistory(day,days=Number(range.value)){
      run(async()=>{await refresh(days,day);status("");});
    }
    tools.append(field("Период",range),field("Дата",date),btn("Все даты периода",()=>changeHistory("")));
    box.append(tools);
    const content=el("div");box.append(content);
    function show(){
      const group=batchesOnly || data.role==="kitchen" ? "batches" : journalType;
      const list=group==="other" ? (data.history || []).filter(h=>!["purchase","production"].includes(h.result?.kind))
        : data[group] || [];
      const displayed=list.filter(row=>!selectedDay || (row.date || new Date(row.at).toLocaleDateString("sv-SE",{timeZone:"Asia/Ho_Chi_Minh"}))===selectedDay);
      content.replaceChildren();
      if(!displayed.length) content.append(el("p","За выбранный период записей нет."));
      if(group==="batches"){
        for(const b of displayed) content.append(batchCard(b));
      }else{
        for(const h of displayed){
          const card=el("details",null,{className:"owner-batch"});
          card.append(el("summary",operations[h.result.kind]+" · "+formatDate.format(new Date(h.at))));
          if(h.note) card.append(el("p",h.note));
          if(h.result.total!=null) card.append(el("p",vnd.format(h.result.total)));
          const rows=(h.result.rows || []).map(row=>[product(row.itemId),areas[row.area] || "—",quantity(row.before,row.itemId),quantity(row.quantity,row.itemId)]);
          if(rows.length) card.append(table(["Позиция","Место","Было","Стало"],rows));
          content.append(card);
        }
      }
    }
    if(type) type.onchange=()=>{journalType=type.value;show();};
    date.onchange=()=>changeHistory(date.value);
    range.onchange=()=>changeHistory("");
    show();
    return box;
  }
  async function loadSuppliers(){
    supplierData=(await request("suppliers")).data;
    render();
  }
  function saveSupplier(payload,message){
    return run(async()=>{
      supplierData=(await request("supplier_save",{payload})).data;
      editor.replaceChildren();
      render();
      status(message);
    },"Сохранение…");
  }
  function supplierEditor(title,submit){
    const form=el("form",null,{className:"owner-card"});
    const fields=el("div",null,{className:"owner-actions"});
    form.append(el("h2",title),fields,el("button","Сохранить",{type:"submit",className:"owner-primary"}),
      btn("Отмена",()=>{if(!busy) editor.replaceChildren();}));
    form.onsubmit=event=>{event.preventDefault();submit();};
    editor.replaceChildren(form);
    editor.scrollIntoView?.({block:"start",behavior:"smooth"});
    return fields;
  }
  function editSupplier(supplier={}){
    const name=el("input",null,{value:supplier.name || "",maxLength:120,required:true});
    const phone=el("input",null,{type:"tel",value:supplier.phone || "",maxLength:40});
    const zaloPhone=el("input",null,{type:"tel",value:supplier.zaloPhone || "",maxLength:30,placeholder:"09… или +84…"});
    const note=el("input",null,{value:supplier.notes || "",maxLength:500});
    const auto=el("input",null,{type:"checkbox",checked:!!supplier.auto});
    const group=supplierEditor(supplier.id ? "Редактировать поставщика" : "Добавить поставщика",()=>saveSupplier({
      kind:"contact",id:supplier.id,name:name.value,phone:phone.value,zaloPhone:zaloPhone.value,notes:note.value,auto:auto.checked
    },"Поставщик сохранён"));
    group.append(field("Название",name),field("Телефон",phone),field("Номер Zalo",zaloPhone),field("Что поставляет",note),
      field("Разрешить автоотправку на этот номер Zalo",auto));
  }
  function editSupplierItem(supplier,rule={}){
    const purchasable=data.stock.filter(item=>["raw_material","packaging","other"].includes(item.item_type) && !item.linked_product_id);
    const item=select(Object.fromEntries(purchasable.map(s=>[s.id,s.name_ru+" · "+units[s.base_unit]])),rule.item_id,"Выберите позицию");
    item.required=true;
    item.disabled=!!rule.item_id;
    const min=number(rule.minimum);
    const target=number(rule.target);
    const hint=el("p");
    function update(){
      const unit=units[catalog(item.value)?.base_unit] || "";
      hint.textContent=unit ? "Количество в "+unit+" Заполните оба поля, чтобы включить дозаказ по остатку." :
        "Оставьте оба поля пустыми, если пока хотите только привязать товар.";
      min.step=target.step=catalog(item.value)?.base_unit==="pcs" ? "1" : "0.001";
      min.required=target.value!=="";
      target.required=min.value!=="";
    }
    const group=supplierEditor(rule.item_id ? "Настроить дозаказ" : "Привязать товар",()=>saveSupplier({
      kind:"link",id:supplier.id,itemId:item.value,minimum:min.value || null,target:target.value || null
    },"Настройки товара сохранены"));
    item.onchange=min.oninput=target.oninput=update;
    group.append(field("Закупаемый товар",item),field("Минимальный остаток",min),field("До какого остатка пополнять",target),hint);
    update();
  }
  function copyReorder(alert){
    const count=new Intl.NumberFormat("vi-VN",{maximumFractionDigits:3}).format(alert.quantity);
    const unit={pcs:"cái",kg:"kg",g:"g",l:"lít",ml:"ml"}[alert.base_unit] || alert.base_unit;
    const location=root.ummaLocations.find(venue=>venue.id===cafe)?.name || "HALAL UMMA";
    const message="Chào anh/chị, vui lòng giao cho "+location+": "+(alert.item_vi || alert.item)+" – "+count+" "+unit+
      ". Anh/chị xác nhận giúp em thời gian giao hàng nhé. Cảm ơn anh/chị!";
    if(!navigator.clipboard?.writeText){
      const output=el("textarea",null,{value:message,readOnly:true});
      supplierEditor("Текст дозаказа",()=>output.select()).append(field("Заявка на вьетнамском",output));
      output.focus();output.select();
      return;
    }
    navigator.clipboard.writeText(message).then(()=>status("Заявка скопирована для Zalo"),()=>status(message));
  }
  function supplierPanel(){
    const box=el("section",null,{className:"owner-card"});
    const reload=btn("Обновить поставщиков",()=>run(async()=>{await loadSuppliers();status("");}));
    if(!supplierData){
      box.append(el("p","Загружаем поставщиков…"),reload);
      return box;
    }
    const {suppliers,alerts,canEdit,configured}=supplierData;
    const tools=el("div",null,{className:"owner-actions"});
    if(canEdit) tools.append(btn("Добавить поставщика",()=>editSupplier(),true));
    tools.append(reload);
    box.append(tools);
    if(!configured) box.append(el("p","Zalo не подключён. Дозаказы по настроенным остаткам появятся в журнале ниже."));
    for(const supplier of suppliers){
      const card=el("details",null,{className:"owner-batch"});
      card.append(el("summary",supplier.name+(supplier.items.length ? " · "+supplier.items.length+" поз." : "")));
      if(supplier.notes) card.append(el("p",supplier.notes));
      card.append(el("p","Телефон "+(supplier.phone || "не указан")+" · Zalo "+(supplier.zaloPhone || "не указан")));
      card.append(el("p",supplier.auto ? "Автоотправка разрешена" : "Автоотправка выключена"));
      if(canEdit){
        const actions=el("div",null,{className:"owner-actions"});
        actions.append(btn("Изменить контакты",()=>editSupplier(supplier)),
          btn("Привязать товар",()=>editSupplierItem(supplier)));
        card.append(actions);
      }
      if(!supplier.items.length) card.append(el("p","Товары ещё не привязаны."));
      else card.append(table(["Товар","Доступно","Минимум","Целевой запас",...(canEdit?["Действия"]:[])],supplier.items.map(item=>{
        const show=value=>value==null ? "—" : displayQty(value,item.base_unit);
        const actions=el("div",null,{className:"owner-actions"});
        if(canEdit) actions.append(btn("Настроить",()=>editSupplierItem(supplier,item)),btn("Отвязать",()=>{
          if(window.confirm("Отвязать «"+item.name_ru+"» от поставщика?")){
            saveSupplier({kind:"unlink",id:supplier.id,itemId:item.item_id},"Товар отвязан");
          }
        }));
        return [item.name_ru,show(item.balance),show(item.minimum),show(item.target),...(canEdit?[actions]:[])];
      })));
      box.append(card);
    }
    const labels={waiting:"Ожидает отправки",submitted:"Передано на отправку",accepted:"Принято Zalo",rejected:"Zalo отклонил",
      unknown:"Результат неизвестен",cancelled:"Отменено, потребность закрыта",manual:"Отправлено вручную"};
    box.append(el("h2","Дозаказы"));
    if(!alerts.length) box.append(el("p","Дозаказов пока нет."));
    else box.append(table(["Дата","Поставщик","Товар","Дозаказать","Отправка","Действие"],alerts.map(a=>{
      const available=!a.resolved_at && ["waiting","rejected","unknown"].includes(a.state);
      const actions=el("div",null,{className:"owner-actions"});
      if(canEdit && available) actions.append(btn("Скопировать заявку",()=>copyReorder(a)),btn("Отправлено вручную",()=>{
        if(window.confirm("Подтвердить, что вы уже отправили эту заявку поставщику?")){
          saveSupplier({kind:"sent_manually",id:a.id},"Ручная отправка записана");
        }
      }));
      return [formatDate.format(new Date(a.created_at)),a.supplier,a.item,displayQty(a.quantity,a.base_unit),
        labels[a.state]+(a.zalo_error ? " · код "+a.zalo_error : ""),actions];
    })));
    return box;
  }
  function supplyDraftPanel(){
    const language=(window.ummaI18n?.language || document.documentElement.lang || "ru").split("-")[0];
    const copy=({
      ru:["Заявки на снабжение","Открыть заявки","Получатель","Источник продукции","Добавить позицию","Количество","Примечание","Сохранить черновик","Черновик не резервирует и не списывает товар, не вызывает курьера.","Черновики","Отменить","Отменить этот черновик?","Отменён","Черновик","Выберите источник, получателя, товар и положительное количество.","Уточните количество (до 3 знаков после запятой).","Повторить сохранение","Сохранено","Удалить строку","Выберите товар","Выберите точку","Нет заявок","Подготовка к открытию"],
      vi:["Yêu cầu cấp hàng","Mở yêu cầu","Nơi nhận","Nơi cấp hàng","Thêm mặt hàng","Số lượng","Ghi chú","Lưu bản nháp","Bản nháp không giữ hàng, không trừ kho và không gọi giao hàng.","Bản nháp","Hủy","Hủy bản nháp này?","Đã hủy","Bản nháp","Chọn nơi cấp, nơi nhận, mặt hàng và số lượng dương.","Kiểm tra số lượng (tối đa 3 chữ số thập phân).","Thử lưu lại","Đã lưu","Xóa dòng","Chọn mặt hàng","Chọn cơ sở","Chưa có yêu cầu","Đang chuẩn bị khai trương"],
      en:["Supply requests","Open requests","Destination","Supply source","Add item","Quantity","Note","Save draft","Drafts do not reserve or deduct stock or dispatch a courier.","Drafts","Cancel","Cancel this draft?","Cancelled","Draft","Choose a source, destination, item and positive quantity.","Check quantity (up to 3 decimal places).","Retry saving","Saved","Remove row","Select item","Select location","No requests","Preparing to open"]
    })[language] || ["Заявки на снабжение","Открыть заявки","Получатель","Источник продукции","Добавить позицию","Количество","Примечание","Сохранить черновик","Черновик не резервирует и не списывает товар, не вызывает курьера.","Черновики","Отменить","Отменить этот черновик?","Отменён","Черновик","Выберите источник, получателя, товар и положительное количество.","Уточните количество (до 3 знаков после запятой).","Повторить сохранение","Сохранено","Удалить строку","Выберите товар","Выберите точку","Нет заявок","Подготовка к открытию"];
    const panel=el("section",null,{className:"owner-card"}), content=el("div");
    const api=(operation,payload={})=>request("supply_drafts",{operation,payload});
    const recoveryKey="umma:erp:supply:pending:"+window.ummaStaffAuth.actorId();
    const recover=()=>{try{return JSON.parse(sessionStorage.getItem(recoveryKey)||"null");}catch{return null;}};
    function keep(payload){try{if(payload) sessionStorage.setItem(recoveryKey,JSON.stringify(payload));else sessionStorage.removeItem(recoveryKey);}catch{}}
    async function load(){
      const {data:result}=await api("list");
      content.replaceChildren();
      const destination=select(Object.fromEntries(result.outlets.map(n=>[n.code,n.display_name+" · "+n.code+(n.status==="planned"?" · "+copy[22]:"")])),"",copy[20]);
      const source=select({},"",copy[20]);
      function sources(){
        const target=result.outlets.find(n=>n.code===destination.value);
        const options=Object.fromEntries(result.sources.filter(s=>target && s.country===target.country && s.city===target.city && s.id!==target.location_id).map(s=>[s.id,s.name]));
        source.replaceChildren(el("option",copy[20],{value:""}),...Object.entries(options).map(([id,name])=>el("option",name,{value:id})));
      }
      destination.onchange=sources;
      const notes=el("textarea",null,{maxLength:500,rows:2});
      const rows=el("div"), form=el("div");
      let rowList=[];
      const options=Object.fromEntries(result.items.map(i=>[i.id,i["name_"+language]||i.name_ru]));
      function add(){
        if(rowList.length>=100)return;
        const row=el("div",null,{className:"owner-actions"});
        const item=select(options,"",copy[19]), qty=number("", "0.001"), unit=el("span");
        item.onchange=()=>{unit.textContent=result.items.find(i=>i.id===item.value)?.base_unit || "";};
        const entry={row,item,qty}; rowList.push(entry);
        row.append(item,field(copy[5],qty),unit,btn(copy[18],()=>{row.remove();rowList=rowList.filter(r=>r!==entry);}));
        rows.append(row);
      }
      let pendingDraft=recover();
      let save;
      async function submit(){
        if(!pendingDraft){
          if(!destination.value||!source.value||!rowList.length||rowList.some(r=>!r.item.value||!r.qty.value||Number(r.qty.value)<=0)) throw Error(copy[14]);
          const lines=rowList.map(r=>({stock_item_id:r.item.value,quantity:Number(r.qty.value)}));
          if(lines.some(x=>!Number.isFinite(x.quantity)||x.quantity>999999999||Math.abs(Math.round(x.quantity*1000)-x.quantity*1000)>1e-6)||new Set(lines.map(x=>x.stock_item_id)).size!==lines.length) throw Error(copy[15]);
          pendingDraft={id:crypto.randomUUID(),source_location_id:source.value,destination_code:destination.value,note:notes.value.trim(),lines};
          keep(pendingDraft);
          for(const item of form.querySelectorAll("input,select,textarea,button")) if(item!==save)item.disabled=true;
          save.textContent=copy[16];
        }
        try {
          await api("create",pendingDraft);
        } catch(error) {
          if(error instanceof ValidationError){keep(null);pendingDraft=null;await load();}
          throw error;
        }
        keep(null);pendingDraft=null;
        await load();status(copy[17]);
      }
      save=btn(pendingDraft?copy[16]:copy[7],()=>run(submit),true);
      if(pendingDraft){
        form.append(el("p",copy[16]),save);
      }else{
        form.append(field(copy[2],destination),field(copy[3],source),rows,btn(copy[4],add),field(copy[6],notes),save);
        if(result.outlets.length===1){destination.value=result.outlets[0].code;sources();}
        add();
      }
      content.append(form,el("h3",copy[9]));
      if(!result.drafts.length)content.append(el("p",copy[21]));
      for(const d of result.drafts){
        const box=el("section",null,{className:"owner-card"});
        const name=result.outlets.find(n=>n.code===d.destination_code)?.display_name||d.destination_code;
        const from=result.sources.find(n=>n.id===d.source_location_id)?.name||d.source_location_id;
        box.append(el("h3",from+" → "+name),el("p",(d.status==="cancelled"?copy[12]:copy[13])+" · "+formatDate.format(new Date(d.created_at))));
        const items=el("ul");
        for(const li of d.lines)items.append(el("li",(li["name_"+language]||li.name_ru)+" · "+displayQty(li.quantity,li.base_unit)));
        box.append(items);
        if(d.note)box.append(el("p",d.note));
        if(d.status==="draft")box.append(btn(copy[10],()=>{if(window.confirm(copy[11]))run(async()=>{await api("cancel",{id:d.id});await load();status("");});}));
        content.append(box);
      }
    }
    panel.append(el("h2",copy[0]),el("p",copy[8]),btn(copy[1],()=>run(load)),content);
    return panel;
  }
  function stocktakeDraftPanel(){
    const language=(window.ummaI18n?.language || document.documentElement.lang || "ru").split("-")[0];
    const copy=({
      ru:["Вечерняя ревизия","Открыть ведомость","Дата ревизии","Фактическое место хранения","Категория","Наименование","Количество","Единица","Партия (если есть)","Примечание","Дата и время пересчёта (Вьетнам)","Сохранить наблюдение","Не проведено. Пустая строка не означает ноль. Считайте физический товар один раз, не дублируйте порции меню.","Сырьё","Полуфабрикаты","Готовая продукция","Товары","Упаковка","Прочее","Записано позиций","Открываем ведомость…","Сохраняем наблюдение…","Уточните количество, место, название и время."],
      en:["Physical stocktake","Open draft","Count date","Physical storage area","Category","Item name","Quantity","Unit","Batch (optional)","Note","Count time (Vietnam)","Save observation","Unposted. Blank does not mean zero. Count a physical item only once, not every menu portion.","Raw materials","Semi-finished","Finished goods","Retail goods","Packaging","Other","Recorded lines","Opening draft…","Saving observation…","Enter quantity, area, item and count time."],
      vi:["Kiểm kê thực tế","Mở bản nháp","Ngày kiểm kê","Vị trí lưu kho thực tế","Nhóm","Tên mặt hàng","Số lượng","Đơn vị","Lô (nếu có)","Ghi chú","Thời điểm kiểm kê (Việt Nam)","Lưu số kiểm kê","Chưa ghi sổ. Ô trống không phải số không. Chỉ đếm hàng thực tế một lần, không đếm trùng các khẩu phần.","Nguyên liệu","Bán thành phẩm","Thành phẩm","Hàng hóa","Bao bì","Khác","Dòng đã ghi","Đang mở…","Đang lưu…","Nhập số lượng, vị trí, tên và thời điểm kiểm kê."]
    })[language] || ["Вечерняя ревизия","Открыть ведомость","Дата ревизии","Фактическое место хранения","Категория","Наименование","Количество","Единица","Партия (если есть)","Примечание","Дата и время пересчёта (Вьетнам)","Сохранить наблюдение","Не проведено. Пустая строка не означает ноль. Считайте физический товар один раз, не дублируйте порции меню.","Сырьё","Полуфабрикаты","Готовая продукция","Товары","Упаковка","Прочее","Записано позиций","Открываем ведомость…","Сохраняем наблюдение…","Уточните количество, место, название и время."];
    const section=el("section",null,{className:"owner-card"});
    const date=el("input",null,{type:"date",value:today()});
    const output=el("div");output.setAttribute("aria-live","polite");
    let draft=null,pending=null;
    const categories={raw_material:copy[13],semi_finished:copy[14],finished_good:copy[15],retail_goods:copy[16],packaging:copy[17],other:copy[18]};
    const area=el("input",null,{type:"text",maxLength:100,required:true});
    const category=select(categories,"raw_material");
    const name=el("input",null,{type:"text",maxLength:180,required:true});
    const qty=number("",0.001);qty.required=true;
    const unit=select({kg:"kg",g:"g",l:"l",ml:"ml",pcs:"pcs",portion:"portion",pack:"pack"},"kg");
    const batch=el("input",null,{type:"text",maxLength:120});
    const note=el("input",null,{type:"text",maxLength:500});
    const observed=el("input",null,{type:"datetime-local",required:true});
    const form=el("form");form.hidden=true;
    const save=el("button",copy[11],{type:"submit",className:"owner-primary"});
    form.append(field(copy[3],area),field(copy[4],category),field(copy[5],name),field(copy[6],qty),field(copy[7],unit),field(copy[8],batch),field(copy[9],note),field(copy[10],observed),save);
    function draw(){
      output.replaceChildren(el("p",copy[19]+": "+draft.lines.length));
      for(const line of draft.lines)output.append(el("p",[categories[line.category],line.area,line.item_name,String(line.quantity)+" "+line.unit,line.batch_ref].filter(Boolean).join(" · ")));
      form.hidden=draft.status!=="draft";
    }
    date.onchange=()=>{draft=null;pending=null;form.hidden=true;output.replaceChildren();};
    const open=btn(copy[1],()=>run(async()=>{
      const {data:loaded}=await request("stocktake_draft",{operation:"prepare",payload:{count_date:date.value}});
      draft=loaded;pending=null;draw();status("");
    },copy[20]),true);
    form.onsubmit=event=>{
      event.preventDefault();
      if(!draft)return;
      if(!area.value.trim()||!name.value.trim()||qty.value===""||!observed.value||!Number.isFinite(Number(qty.value))||Number(qty.value)<0){status(copy[22],true);return;}
      const values={area:area.value.trim(),category:category.value,item_name:name.value.trim(),quantity:Number(qty.value),unit:unit.value,batch_ref:batch.value.trim(),note:note.value.trim(),observed_at:observed.value+":00+07:00"};
      const signature=JSON.stringify(values);
      if(!pending||pending.signature!==signature)pending={signature,line:{id:crypto.randomUUID(),...values}};
      run(async()=>{
        const {data:saved}=await request("stocktake_draft",{operation:"save",payload:{draft_id:draft.draft_id,revision:draft.revision,lines:[pending.line]}});
        draft=saved;pending=null;name.value="";qty.value="";batch.value="";note.value="";draw();status("");
      },copy[21]);
    };
    section.append(el("h2",copy[0]),el("p",copy[12]),field(copy[2],date),open,output,form);
    return section;
  }
  function locationControlsPanel(){
    const lang=(window.ummaI18n?.language || document.documentElement.lang || "ru").split("-")[0];
    const copy=({
      ru:["Учёт по точкам","Показать показатели","Загрузка…","7 дней","30 дней","90 дней","Собственная","Франшиза","Оператор не назначен","Нет данных учёта","Завершённые заказы","Сумма завершённых заказов","Подтверждённые поступления","Возвраты","Записанные расходы","Позиций с остатком","Позиций без себестоимости","Нарушения остатков","Стоимость только оценённых остатков","Данные по локации, не по юридическому оператору. Не прибыль; учёт может быть неполным. Остатки — на момент запроса.","Оператор на текущую дату","Неактивная","Действующая"],
      vi:["Kế toán theo cơ sở","Xem chỉ số","Đang tải…","7 ngày","30 ngày","90 ngày","Tự sở hữu","Nhượng quyền","Chưa chỉ định đơn vị vận hành","Chưa có dữ liệu kế toán","Đơn đã hoàn thành","Tổng đơn đã hoàn thành","Tiền thu đã xác nhận","Hoàn tiền","Chi phí đã ghi nhận","Mặt hàng có tồn kho","Mặt hàng thiếu giá vốn","Lỗi tồn kho","Giá trị tồn kho đã định giá","Dữ liệu theo cơ sở, không theo pháp nhân. Không phải lợi nhuận; dữ liệu có thể chưa đầy đủ. Tồn kho tại thời điểm truy vấn.","Đơn vị vận hành hiện tại","Ngừng hoạt động","Đang hoạt động"],
      en:["Location accounts","Show location metrics","Loading…","7 days","30 days","90 days","Company-owned","Franchise","Operator unassigned","No accounting data","Completed orders","Completed order total","Confirmed receipts","Refunds","Recorded expenses","Items in stock","Items without cost","Stock anomalies","Valued stock only","Data by physical location, not legal operator. Not profit; records may be incomplete. Stock is current at request time.","Current operator","Inactive","Active"]
    })[lang] || ["Учёт по точкам","Показать показатели","Загрузка…","7 дней","30 дней","90 дней","Собственная","Франшиза","Оператор не назначен","Нет данных учёта","Завершённые заказы","Сумма завершённых заказов","Подтверждённые поступления","Возвраты","Записанные расходы","Позиций с остатком","Позиций без себестоимости","Нарушения остатков","Стоимость только оценённых остатков","Данные по локации, не по юридическому оператору. Не прибыль; учёт может быть неполным. Остатки — на момент запроса.","Оператор на текущую дату","Неактивная","Действующая"];
    const panel=el("section",null,{className:"owner-card"});
    const period=select({7:copy[3],30:copy[4],90:copy[5]},"30");
    period.setAttribute("aria-label",copy[4]);
    const output=el("div");output.setAttribute("aria-live","polite");
    const money=new Intl.NumberFormat(({ru:"ru-RU",vi:"vi-VN",en:"en-GB"})[lang]||"ru-RU",{style:"currency",currency:"VND",maximumFractionDigits:0});
    period.onchange=()=>output.replaceChildren();
    const show=btn(copy[1],()=>run(async()=>{
      output.replaceChildren();
      const days=Number(period.value);
      const {data:report}=await request("location_controls",{days});
      if(Number(period.value)!==days)return;
      output.append(el("p",report.from_date+" — "+report.through_date+" (VN)"));
      for(const loc of report.locations){
        const card=el("section",null,{className:"owner-card"});
        const model=loc.current_operating_model==="owned"?copy[6]:loc.current_operating_model==="franchise"?copy[7]:copy[8];
        card.append(el("h3",loc.name),el("p",[loc.code,loc.city,loc.active?copy[22]:copy[21]].filter(Boolean).join(" · ")),el("p",copy[20]+": "+model+(loc.current_legal_operator?" · "+loc.current_legal_operator:"")));
        const m=loc.metrics;
        if(!m){card.append(el("p",copy[9]));output.append(card);continue;}
        const list=el("dl");
        for(const [label,value] of [[copy[10],m.completed_orders],[copy[11],money.format(m.completed_order_total_vnd)],[copy[12],money.format(m.confirmed_receipts_vnd)],[copy[13],money.format(m.recorded_refunds_vnd)],[copy[14],money.format(m.recorded_expenses_vnd)],[copy[15],m.positive_stock_items],[copy[16],m.missing_cost_items],[copy[17],m.stock_anomalies],[copy[18],money.format(m.known_stock_value_vnd)]]) list.append(el("dt",label),el("dd",String(value)));
        card.append(list);output.append(card);
      }
      status("");
    },copy[2]),true);
    panel.append(el("h2",copy[0]),el("p",copy[19]),period,show,output);
    return panel;
  }
  function networkReadinessPanel(){
    const language=(window.ummaI18n?.language || document.documentElement.lang || "ru").split("-")[0];
    const copy=({
      ru:["Контроль сети","Проверить точки","Проверяем сеть…","Действующая","Неактивная","Позиции с остатками","Готовая продукция без связи с меню","Утверждённые техкарты владельца","Последняя учётная ревизия","Проведённые производственные партии","Проверка остатков отключена","Проверка остатков не приостановлена","Нет данных","Это учётные данные, не подтверждение фактических остатков.","Операции производства владельца","Нарушения резервов"],
      vi:["Kiểm soát mạng lưới","Kiểm tra cơ sở","Đang kiểm tra…","Đang hoạt động","Ngừng hoạt động","Mặt hàng có tồn kho","Thành phẩm chưa liên kết thực đơn","Công thức đã được chủ duyệt","Kiểm kê ghi nhận gần nhất","Lô sản xuất đã ghi sổ","Kiểm tra tồn kho đang tạm dừng","Kiểm tra tồn kho không bị tạm dừng","Chưa có dữ liệu","Dữ liệu sổ sách, không xác nhận tồn kho thực tế.","Nghiệp vụ sản xuất của chủ","Lỗi giữ hàng"],
      en:["Network readiness","Check locations","Checking network…","Active","Inactive","Items with stock","Finished items not linked to menu","Owner-approved recipes","Last recorded count","Posted production batches","Stock checks paused","Stock checks not paused","No data","Accounting records do not verify physical stock.","Owner production operations","Reservation violations"]
    })[language] || ["Контроль сети","Проверить точки","Проверяем сеть…","Действующая","Неактивная","Позиции с остатками","Готовая продукция без связи с меню","Утверждённые техкарты владельца","Последняя учётная ревизия","Проведённые производственные партии","Проверка остатков отключена","Проверка остатков не приостановлена","Нет данных","Это учётные данные, не подтверждение фактических остатков.","Операции производства владельца","Нарушения резервов"];
    const panel=el("section",null,{className:"owner-card"});
    const report=el("div"); report.setAttribute("aria-live","polite");
    const locale=({ru:"ru-RU",vi:"vi-VN",en:"en-GB"})[language] || "ru-RU";
    const date=value=>value ? new Intl.DateTimeFormat(locale,{dateStyle:"short",timeStyle:"short",timeZone:"UTC"}).format(new Date(value))+" UTC" : copy[12];
    const check=btn(copy[1],()=>run(async()=>{
      report.replaceChildren();
      const {data:network}=await request("network_readiness");
      report.append(el("p",date(network.as_of)));
      for(const location of network.locations){
        const card=el("section",null,{className:"owner-card"});
        card.append(el("h3",location.name),el("p",[location.city,location.country,location.is_active ? copy[3]:copy[4]].filter(Boolean).join(" · ")));
        if(["cafe","restaurant"].includes(location.location_type)) card.append(el("p",location.cafe_stock_checks_paused ? copy[10]:copy[11]));
        const metrics=[[copy[5],location.positive_stock_items],[copy[6],location.unlinked_finished_stock_items],[copy[7],location.approved_owner_recipes],[copy[8],date(location.last_recorded_count)],[copy[9],location.posted_production_batches],[copy[14],location.recorded_owner_production_operations],[copy[15],location.reservation_violations]];
        const list=el("dl");
        for(const [label,value] of metrics) list.append(el("dt",String(label)),el("dd",String(value)));
        card.append(list);
        report.append(card);
      }
      status("");
    },copy[2]),true);
    panel.append(el("h2",copy[0]),el("p",copy[13]),check,report);
    return panel;
  }
  function render(){
    if(data?.role==="kitchen" && activeTab==="purchases") activeTab="ingredients";
    for(const button of nav.children){
      button.hidden=["purchases","suppliers"].includes(button.dataset.warehouseTab) && (!data || data.role==="kitchen");
      button.setAttribute("aria-pressed",String(button.dataset.warehouseTab===activeTab));
    }
    stats.replaceChildren();
    if(!data) return;
    const embeddedKitchen=data.role==="kitchen" && !!root.closest("#webIngredients");
    if(root.closest("#webIngredients")){
      document.dispatchEvent(new CustomEvent("umma:warehouse-ingredients",{
        detail:{locationId:cafe,visible:embeddedKitchen && activeTab==="ingredients"}
      }));
    }
    if(activeTab==="ingredients" && embeddedKitchen) return;
    if(activeTab==="ingredients" || activeTab==="finished"){
      stats.append(stockPanel());
      if(activeTab==="ingredients" && data.role==="owner") stats.append(stocktakeDraftPanel(),locationControlsPanel(),networkReadinessPanel(),supplyDraftPanel(),openingReviewPanel());
    }
    else if(activeTab==="purchases") stats.append(purchasesPanel());
    else if(activeTab==="recipes") stats.append(recipePanel());
    else if(activeTab==="suppliers") stats.append(supplierPanel());
    else stats.append(historyPanel(activeTab==="batches"));
    if(activeTab==="journal" && data.role!=="kitchen") stats.append(analysisPanel());
  }
  function historyScope(section=activeTab){
    return section==="purchases" ? purchaseFilters : {days:historyDays,day:selectedDay};
  }
  async function refresh(days=historyScope().days,day=historyScope().day,section=activeTab){
    data=(await request("dashboard",{days,...(day ? {historyDate:day} : {})})).data;
    loadedDay=day;
    loadedDays=data.days;
    if(section==="purchases"){
      purchaseFilters.day=day;
      purchaseFilters.days=data.days;
    }else{
      selectedDay=day;
      historyDays=data.days;
    }
    activeTab=section;
    root.querySelector("[data-owner-invoices]").hidden=data.role==="kitchen";
    render();
  }
  function analysisPanel(){
    const finance=el("section",null,{className:"owner-card"});
    const range=select(warehousePeriods,String(data.days));
    range.onchange=()=>run(async()=>{await refresh(Number(range.value));status("");});
    finance.append(el("h2","Себестоимость и расход"),field("Период",range),
      el("p","Оплачено и выдано: "+data.sales.portions+" порций · "+vnd.format(data.sales.grossLineRevenue)+" по строкам блюд"),
      details("Расход и потери",data.flows.map(f=>[product(f.item_id),f.used==null ? "" : "расход "+quantity(f.used,f.item_id),
        f.wasted==null ? "" : "списано "+quantity(f.wasted,f.item_id),f.known_loss==null ? "" : "потери "+vnd.format(f.known_loss),
        f.min_purchase==null ? "" : "закупочные цены "+vnd.format(f.min_purchase)+"–"+vnd.format(f.max_purchase)].filter(Boolean).join(" · "))),
      details("Низкие остатки",data.flows.flatMap(f=>{
        const s=catalog(f.item_id);
        if(!s || !(f.used>0)) return [];
        const days=(Number(s.quantity)+Number(s.kitchen))*data.days/f.used;
        return days<2 ? [s.name_ru+" · примерно "+days.toFixed(1)+" дн. по учтённому расходу"] : [];
      })),
      details("Нормы из измеренных партий",data.norms.map(n=>product(n.outputId)+" · "+product(n.itemId)+" · "+
        (n.quantity==null ? "недостаточно данных" : quantity(n.quantity,n.itemId)+" на единицу"+(n.confidence==="inventory" ? " · подтверждено инвентаризациями" : " · предварительная оценка"))+
        " · "+n.observations+" наблюдений · "+n.low+"–"+n.high)),
      details("Утверждённые техкарты",data.recipes.map(r=>product(r.output_id)+" · "+formatDate.format(new Date(r.approved_at)))));
    finance.append(el("p","Оценённая себестоимость выданных заказов · "+vnd.format(data.sales.knownCost)+
      " · порций без оценки: "+data.sales.unpricedPortions));
    if(data.sales.grossProfit!=null) finance.append(el("p","Валовая прибыль по блюдам · "+vnd.format(data.sales.grossProfit)+
      (data.sales.grossMargin==null ? "" : " · маржа "+data.sales.grossMargin+"%")));
    if(data.sales.refunds>0) finance.append(el("p","Есть возвраты. Для расчёта маржи нужна сверка."));
    const panel=el("details",null,{className:"owner-card"});
    panel.append(el("summary","Аналитика расхода и себестоимости"),finance);
    if(data.role==="owner") panel.append(
      btn(operations.mode,()=>openManual("mode")),btn(operations.reorder,()=>openManual("reorder")));
    return panel;
  }
  function open(draft){
    if(!data) return status("Дождитесь загрузки складских остатков",true);
    if(pending) return status("Сначала проверьте предыдущую операцию",true);
    if(data.role==="kitchen" && ["purchase","count"].includes(draft.kind)) return status("Проведение доступно владельцу и менеджеру",true);
    const form=el("form",null,{className:"owner-card"});
    const kind=draft.kind;
    const key=crypto.randomUUID();
    form.append(el("h2",operations[kind]));
    if(draft.question) form.append(el("p",draft.question,{className:"owner-review"}));
    if(draft.source==="invoice") form.append(el("p","Сверьте каждую строку и сумму с оригиналом.",{className:"owner-review"}));
    const fields={};
    const group=el("div",null,{className:"owner-actions"});
    function control(id,label,input){fields[id]=input;group.append(field(label,input));return input;}
    if(kind==="count") control("full","Вид пересчёта",select({partial:"Выбранные товары",full:"Полная ведомость"},draft.full ? "full" : "partial")).onchange=e=>{
      const full=e.target.value==="full";
      open({...draft,full,lines:full ? data.stock.flatMap(s=>[{itemId:s.id,area:"main"},...(s.item_type==="finished_good" ? [] : [{itemId:s.id,area:"kitchen"}])]) : [{}]});
    };
    if(kind==="production"){
      control("date","Дата выпуска",el("input",null,{type:"date",required:true,max:today(),value:draft.date || today()}));
      control("inputArea","Откуда списать ингредиенты",select(areas,draft.inputArea || "main"));
      control("plannedQuantity","План выпуска (если есть)",number(draft.plannedQuantity));
      control("usageBasis","Расход ингредиентов",select({actual:"Указать фактический расход",unknown:"Записать только выпуск"},draft.usageBasis || "actual"));
    }
    if(kind==="purchase"){
      control("supplier","Поставщик",el("input",null,{value:draft.supplier || "",required:draft.source==="invoice"}));
      control("date","Дата прихода",el("input",null,{type:"date",required:true,max:today(),value:draft.date || (draft.source==="invoice" ? "" : today())}));
      control("number","Номер накладной",el("input",null,{value:draft.number || ""}));
      const extras=el("details");
      const fieldsBox=el("div",null,{className:"owner-actions"});
      extras.append(el("summary","Скидка, доставка и реквизиты накладной"),fieldsBox);
      const extra=(id,label,input)=>{fields[id]=input;fieldsBox.append(field(label,input));};
      extra("part","Номер части поставки",number("","1"));
      for(const [id,label] of Object.entries({discount:"Скидка, VND",delivery:"Доставка, VND",tax:"Налог, VND",total:"Итого по накладной, VND"})){
        extra(id,label,number(draft[id],"1"));
      }
      group.append(extras);
    }
    if(["transfer","return","waste"].includes(kind)) control("area",kind==="transfer" ? "Откуда перемещаем" : "Место хранения",select(areas,draft.area || "main"));
    if(["return","waste"].includes(kind)) control("note","Причина",el("input",null,{required:true,value:draft.note || ""}));
    if(kind==="mode") control("mode","Режим",select({A:"A · Фактический учёт",B:"B · Предварительная оценка",C:"C · Утверждённая техкарта"},draft.mode || "A"));
    if(kind==="item"){
      control("productId","Связать блюдо меню",select(Object.fromEntries((data.menuLinks || []).map(p=>[p.id,p.name])),null,"Самостоятельная позиция"));
      control("name","Название",el("input"));
      control("itemType","Категория",select({raw_material:"Ингредиент",semi_finished:"Полуфабрикат",finished_good:"Готовая продукция",
        packaging:"Упаковка",other:"Расходные материалы"},draft.itemType || "raw_material"));
      control("unit","Базовая единица",select(units,draft.itemType==="finished_good" ? "pcs" : "kg"));
      function linked(){
        const attached=!!fields.productId.value;
        if(attached){fields.itemType.value="finished_good";fields.unit.value="portion";}
        fields.itemType.disabled=fields.unit.disabled=fields.name.disabled=attached;
        fields.name.required=!attached;
      }
      fields.productId.onchange=linked;
      linked();
    }
    if(kind==="reorder"){
      control("itemId","Позиция",select(Object.fromEntries(data.stock.filter(s=>["raw_material","packaging"].includes(s.item_type))
        .map(s=>[s.id,s.name_ru])),null,"Выберите позицию")).required=true;
      control("leadDays","Срок поставки, дней",number("","1")).required=true;
      control("shelfDays","Срок хранения, дней",number("","1")).required=true;
    }
    const hasRows=!["mode","item","reorder"].includes(kind);
    form.append(group);
    const rows=[];
    const production=["production","recipe"].includes(kind);
    const preview=el("div",null,{className:"owner-preview"});
    let update=()=>{};
    function line(value,list,ingredient=false){
      const part=el("fieldset",null,{className:"owner-line"});
      if(value.label || value.uncertain) part.append(el("legend",value.label || "Сомнительная строка",{className:value.uncertain ? "owner-review" : ""}));
      const options=data.stock.filter(s=>ingredient ? s.item_type!=="finished_good" :
        production ? finished(s) :
        kind==="purchase" ? ["raw_material","packaging","other"].includes(s.item_type) && !s.linked_product_id :
        kind==="transfer" ? s.item_type!=="finished_good" : true);
      const item=select(Object.fromEntries(options.map(s=>[s.id,s.name_ru+" · "+units[s.base_unit]])),value.itemId,"Выберите позицию");
      item.required=true;
      const qty=number(value.quantity);qty.required=true;
      const unit=select({},null);unit.required=true;
      function setUnits(requested){
        const base=catalog(item.value)?.base_unit;
        const compatible={g:["g","kg"],kg:["kg","g"],l:["l","ml"],ml:["ml","l"]};
        const options=base ? compatible[base] || [base] : [];
        unit.replaceChildren(...options.map(code=>el("option",units[code] || code,{value:code})));
        unit.value=options.includes(requested) ? requested : (base || "");
        qty.step=base==="pcs" ? "1" : "any";
      }
      setUnits(value.unit);
      const place=select(areas,value.area || "main");
      const price=kind==="purchase" ? number(value.unitCost) : null;
      const total=kind==="purchase" ? number(value.lineTotal,"1") : null;
      const current=el("small");
      const row={item,qty,unit,place,price,total,ingredient,label:value.label,part};rows.push(row);
      function countLabel(){
        const position=catalog(item.value);
        current.textContent=position ? "Учётный остаток: "+quantity(place.value==="kitchen" ? position.kitchen : position.quantity,position.id) : "";
      }
      item.onchange=()=>{setUnits();countLabel();update();};
      place.onchange=countLabel;
      part.append(field(ingredient ? "Ингредиент" : production ? "Продукция" : "Позиция",item),field(production && !ingredient ? (kind==="recipe" ? "Выход по техкарте" : "Фактический выпуск") : "Количество",qty),field("Единица",unit));
      if(kind==="count"){part.append(field("Место",place),current);countLabel();}
      if(price){price.required=true;part.append(field("Цена за выбранную единицу, VND",price),field("Сумма по накладной, VND",total));}
      if(draft.full) {item.disabled=true;unit.disabled=true;place.disabled=true;}
      if(!draft.full && (!production || ingredient)) part.append(btn("Убрать",()=>{rows.splice(rows.indexOf(row),1);part.remove();update();}));
      list.append(part);
    }
    if(hasRows){
      const list=el("div");
      (draft.lines?.length ? draft.lines : [{}]).forEach(row=>line(row,list));
      form.append(list);
      if(!production && !draft.full) form.append(btn("Добавить позицию",()=>line({},list)));
    }
    if(production){
      const ingredients=el("section");
      const ingredientList=el("div");
      ingredients.append(el("h3","Состав партии"),ingredientList);
      (draft.inputs?.length ? draft.inputs : [{}]).forEach(row=>line(row,ingredientList,true));
      const add=btn("Добавить ингредиент",()=>{line({},ingredientList,true);update();});
      const fill=btn("Подставить нормы на фактический выпуск",()=>{
        const {standard,output}=batchValues();
        if(!standard || !output) return;
        for(const row of rows.filter(row=>row.ingredient)){
          rows.splice(rows.indexOf(row),1);row.part.remove();
        }
        for(const row of standard.rows){
          const base=catalog(row.itemId)?.base_unit;
          const step=base==="pcs" ? 1 : 1000;
          const qty=Math.round(row.quantity*output/standard.yield*step)/step;
          if(qty>0) line({...row,quantity:qty},ingredientList,true);
        }
        update();
      });
      const stockNote=el("p");
      ingredients.append(add);
      if(kind==="production") ingredients.append(fill,stockNote);
      form.append(ingredients);
      function batchValues(){
        const main=rows.find(row=>!row.ingredient);
        const base=catalog(main.item.value)?.base_unit;
        const output=calc(main.qty.value,main.unit.value,base);
        const standard=(data.standards || []).find(r=>r.output_id===main.item.value);
        return {main,base,output,standard};
      }
      update=()=>{
        const {main,base,output,standard}=batchValues();
        const known=kind==="recipe" || fields.usageBasis.value==="actual";
        ingredients.hidden=!known;
        for(const ingredient of rows.filter(row=>row.ingredient)){
          ingredient.item.disabled=ingredient.qty.disabled=ingredient.unit.disabled=!known;
        }
        fill.hidden=!standard || !(output>0) || standard.rows.some(r=>!catalog(r.itemId));
        if(kind==="production"){
          stockNote.textContent=standard ? "Сверьте подставленные нормы с тем, что фактически израсходовали." : "По этой партии можно будет рассчитать и утвердить техкарту.";
          fields.plannedQuantity.step=base==="pcs" ? "1" : "any";
        }
        preview.replaceChildren();
        if(!(output>0)) return;
        if(kind==="production"){
          const planned=fields.plannedQuantity.value;
          if(Number(planned)>0) preview.append(el("p","План "+displayQty(planned,main.unit.value)+" · отклонение "+
            signed(roundQty(output-calc(planned,main.unit.value,base)),main.item.value)));
        }
        if(!known) return;
        const inputs=rows.filter(row=>row.ingredient && row.item.value && Number(row.qty.value)>0)
          .map(row=>({itemId:row.item.value,quantity:calc(row.qty.value,row.unit.value,catalog(row.item.value)?.base_unit)}));
        if(!inputs.length) return;
        const batch={standard:kind==="production" ? standard : null,usageBasis:"actual",rows:inputs,yield:output,outputId:main.item.value};
        preview.append(el("h3",batch.standard ? "Норма и фактический расход" : "Расход на единицу продукции"),
          table(["Ингредиент","Расход партии","Норма на выпуск","Отклонение","На единицу"],comparison(batch)));
        const estimatedYield=yieldByStandard(batch);
        if(estimatedYield) preview.append(estimatedYield);
      };
      form.oninput=update;
      form.onchange=update;
      update();
    }
    if(kind==="purchase"){
      update=()=>{
        const subtotal=rows.reduce((sum,row)=>sum+Math.round(Number(row.qty.value)*Number(row.price.value)),0);
        const total=subtotal+Number(fields.delivery.value)+Number(fields.tax.value)-Number(fields.discount.value);
        preview.textContent="Сумма поступления "+vnd.format(total);
      };
      form.oninput=update;
      update();
    }
    form.append(preview);
    form.append(field(kind==="recipe" ? "Утверждаю состав" : "Проверил позиции и подтверждаю проведение",
      el("input",null,{type:"checkbox",required:true})),el("button","Провести",{type:"submit",className:"owner-primary"}),
      btn("Отмена",()=>{if(!busy) editor.replaceChildren();}));
    form.onsubmit=e=>{
      e.preventDefault();
      const payload={kind,source:draft.source};
      if(draft.hash) payload.hash=draft.hash;
      if(kind==="production") payload.standardId=(data.standards || []).find(r=>r.output_id===rows[0].item.value)?.id ?? null;
      for(const [field,input] of Object.entries(fields)){
        if(field==="full") payload.full=input.value==="full";
        else if(!input.disabled && input.value!=="") payload[field]=input.value;
      }
      if(hasRows){
        const encode=row=>{
          const item=catalog(row.item.value);
          const value={itemId:row.item.value,quantity:row.qty.value,unit:row.unit.value};
          if(kind==="count"){
            value.area=row.place.value;
            value.expected=value.area==="kitchen" ? item?.kitchen : item?.quantity;
          }
          if(row.price) value.unitCost=row.price.value;
          if(row.total?.value) value.lineTotal=row.total.value;
          if(row.label) value.label=row.label;
          return value;
        };
        payload.lines=rows.filter(row=>!row.ingredient).map(encode);
        if(production) payload.inputs=payload.usageBasis==="unknown" ? [] : rows.filter(row=>row.ingredient).map(encode);
        if(kind==="production" && payload.usageBasis==="actual" && !payload.inputs.length){
          status("Добавьте фактически использованные ингредиенты или выберите «Записать только выпуск».",true);
          return;
        }
      }
      run(()=>post({key,payload}),"Проведение…");
    };
    editor.replaceChildren(form);
    editor.scrollIntoView?.({block:"start",behavior:"smooth"});
  }
  async function record(button,language,command){
    if(recording?.state==="recording"){recording.stop();return;}
    if(!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {status("Используйте текстовый ввод",true);return;}
    const stream=await navigator.mediaDevices.getUserMedia({audio:true});
    const chunks=[];
    let recorder;
    try{recorder=new MediaRecorder(stream);}catch(error){stream.getTracks().forEach(t=>t.stop());throw error;}
    recording=recorder;
    recorder.ondataavailable=e=>{if(e.data.size) chunks.push(e.data);};
    const timer=setTimeout(()=>{if(recorder.state==="recording") recorder.stop();},30000);
    recorder.onstop=()=>{
      clearTimeout(timer);
      stream.getTracks().forEach(t=>t.stop());
      recording=null;
      button.textContent="Записать голос";
      run(async()=>{
        const result=await request("voice",{language},new Blob(chunks,{type:recorder.mimeType.split(";")[0]}));
        command.value=transcript=result.text;
        status("Проверьте текст и нажмите «Разобрать»");
      },"Распознавание речи…");
    };
    recorder.start();
    button.textContent="Остановить запись";
    status("Запись до 30 секунд");
  }
  function init(){
    if(!root || root.dataset.initialized) return;
    root.dataset.initialized="1";
    const venues=root.ummaLocations || [];
    const title=el("header",null,{className:"owner-actions"});
    const embedded=!!root.closest("#webIngredients");
    if(new URLSearchParams(window.location.search).get("section")==="purchases") activeTab="purchases";
    title.append(el("h1","Склад кафе",{id:"ingredientTitle"}));
    if(!embedded) title.append(el("a","В рабочий кабинет",{href:"staff.html?work=stock"}));
    root.append(title);
    if(!venues.length){root.append(el("p","Нет доступа к складу кафе"));return;}
    const location=select(Object.fromEntries(venues.map(v=>[v.id,v.name])));
    if(venues.length>1) title.append(field("Кафе",location));
    title.append(btn("Обновить",()=>run(async()=>{await refresh();status("");})));
    nav=el("nav",null,{className:"owner-tabs"});nav.setAttribute("aria-label","Разделы склада");
    for(const [id,name] of Object.entries(tabs)){
      const button=btn(name,()=>{
        if(busy || !data || activeTab===id) return;
        if(editor.firstChild && !window.confirm("Закрыть незавершённую форму?")) return;
        editor.replaceChildren();query="";
        const {days,day}=historyScope(id);
        if(day!==loadedDay || days!==loadedDays){
          run(async()=>{
            await refresh(days,day,id);
            if(id==="suppliers") await loadSuppliers();
            status("");
          });
          return;
        }
        activeTab=id;render();
        if(id==="suppliers") run(async()=>{await loadSuppliers();status("");});
      });
      button.dataset.warehouseTab=id;
      button.hidden=["purchases","suppliers"].includes(id);
      nav.append(button);
    }
    const panel=el("details",null,{className:"owner-card owner-assistant"});
    panel.append(el("summary","Голос, текст и фото накладной"));
    const voice=el("div",null,{className:"owner-actions"});
    const command=el("textarea",null,{required:true,maxLength:4000,placeholder:"Привезли 20 кг риса по 25 000 донгов за килограмм"});
    const lang=select({ru:"Русский",vi:"Tiếng Việt",en:"English"},"ru");
    const mic=btn("Записать голос",()=>{
      if(!busy) record(mic,lang.value,command).catch(error=>status(error.name==="NotAllowedError" ? "Разрешите доступ к микрофону" : error.message,true));
    },true);
    voice.append(mic,field("Язык записи",lang));
    const invoices=el("div",null,{className:"owner-actions",hidden:true});invoices.dataset.ownerInvoices="";
    for (const camera of [true,false]){
      const input=el("input",null,{type:"file",hidden:true,accept:camera ? "image/jpeg,image/png,image/webp" : "image/jpeg,image/png,image/webp,application/pdf"});
      if(camera) input.setAttribute("capture","environment");
      input.onchange=()=>{
        const file=input.files[0];input.value="";
        if(file) run(async()=>{
          const result=await request("invoice",{},file);
          status(result.question || "");
          if(result.draft) open(result.draft);
        },"Распознавание накладной…");
      };
      invoices.append(btn(camera ? "Фото накладной" : "Загрузить фото или PDF",()=>{if(!busy && !recording) input.click();}),input);
    }
    const form=el("form");
    form.append(field("Команда или вопрос",command),el("button","Разобрать",{type:"submit",className:"owner-primary"}));
    form.onsubmit=e=>{
      e.preventDefault();
      if(recording) return;
      run(async()=>{
        const text=command.value.trim();
        const interpreted=await request("interpret",{text:question ? question+"\nУточнение: "+text : text,source:text===transcript ? "voice" : "text"});
        status(interpreted.answer || interpreted.question || interpreted.draft?.question || "");
        if(interpreted.draft) open(interpreted.draft);
        if(interpreted.question || interpreted.draft?.question){question=text;command.value="";}else question="";
      },"Разбор команды…");
    };
    info=el("p",null,{className:"owner-message"});info.setAttribute("role","status");
    pendingPanel=el("div");editor=el("div");stats=el("div",null,{className:"owner-grid"});
    panel.append(voice,invoices,form);
    root.append(info,pendingPanel,nav,editor,stats,panel);
    function venue(){
      cafe=location.value;data=null;supplierData=null;question="";query="";
      if(activeTab==="suppliers") activeTab="ingredients";
      purchaseFilters.supplier="all";purchaseFilters.query="";
      editor.replaceChildren();stats.replaceChildren();invoices.hidden=true;
      try{pending=JSON.parse(sessionStorage.getItem(pendingKey()) || "null");}catch{pending=null;}
      showPending();
      run(async()=>{await refresh();status("");});
    }
    location.onchange=()=>{if(busy || recording) location.value=cafe;else venue();};
    venue();
  }
  document.addEventListener("umma:owner-manager-open",init);
  document.addEventListener("umma:staff-tab",event=>{
    if(event.detail!=="stock" || !root?.ummaLocations) return;
    if(!root.dataset.initialized) init();
    else if(!editor?.firstChild && !pending) run(async()=>{await refresh();status("");});
  });
  if(root?.ummaLocations && !root.closest("#webIngredients")?.hidden) init();
})();
