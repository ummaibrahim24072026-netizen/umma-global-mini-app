(() => {
  "use strict";
  const root=document.getElementById("webOwnerManager");
  const api="https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-owner-manager";
  const operations={purchase:"Поступление",transfer:"Перемещение",production:"Выпуск партии",count:"Инвентаризация",
    waste:"Списание",return:"Возврат",recipe:"Утвердить техкарту",mode:"Режим учёта",item:"Складская позиция",reorder:"Настроить закупку"};
  const units={kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порций"};
  const areas={main:"Склад сырья",kitchen:"Центральная кухня"};
  const tabs={ingredients:"Склад сырья",purchases:"Закупки",finished:"Готовая продукция",batches:"Центральная кухня",recipes:"Техкарты",suppliers:"Поставщики",journal:"История"};
  const formatNumber=new Intl.NumberFormat("ru-RU",{maximumFractionDigits:6});
  const colors={positive:"owner-more",negative:"owner-less"};
  const displayQty=(qty,unit)=>formatNumber.format(Number(qty))+" "+(units[unit] || unit || "");
  const vnd=new Intl.NumberFormat("ru-RU",{style:"currency",currency:"VND"});
  const formatDate=new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"});
  let cafe,data,info,editor,stats,pendingPanel,pending,recording,recognition,busy=false,question="",transcript="",supplierData=null,activeTab="ingredients",query="",journalType="other",selectedDay="",nav,lastBatch;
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
    if(isFinished) {
      actions.append(btn("Записать выпуск",()=>openManual("production",{inputArea:"kitchen",inputs:[]}),true));
      box.append(el("p","Готовые блюда меню пока поступают в остаток точки при выпуске. Отдельная передача готовых блюд на стойку ещё не включена."));
    }
    else {
      if(data.role!=="kitchen") actions.append(btn("Приход на склад",()=>openManual("purchase"),true));
      actions.append(btn("Со склада на кухню",()=>openManual("transfer",{area:"main"}),true),btn("Возврат с кухни на склад",()=>openManual("transfer",{area:"kitchen"})));
      box.append(el("p","Принимайте сырьё по накладной на склад. Перед приготовлением оформляйте перемещение на центральную кухню. Остатки учитываются отдельно."));
    }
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
    const compact=document.body.classList.contains("work-owner");
    if(compact)results.classList.add("owner-stock-compact");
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
      const headers=["Позиция","Всего",isFinished?"На продаже / кухня":"Склад сырья / центральная кухня",...(priced?[isFinished ? "Себестоимость за ед." : "Средняя закупочная цена","Стоимость остатка"]:[])];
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
    box.append(actions,more,field("Поиск позиции",search));
    if(compact){
      const toggle=btn("Показать места хранения и стоимость",()=>{
        const expanded=results.classList.toggle("owner-stock-detailed");
        toggle.textContent=expanded?"Скрыть дополнительные столбцы":"Показать места хранения и стоимость";
        toggle.setAttribute("aria-expanded",String(expanded));
      });
      toggle.setAttribute("aria-expanded","false");
      box.append(toggle);
    }
    box.append(results);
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
  const latestStandard=id=>(data.standards||[]).find(r=>r.output_id===id);
  const ledgerQty=q=>Number.isFinite(q)&&q>0&&q<=9999999&&Math.abs(q-Math.round(q*1000)/1000)<1e-8;
  function sameStandard(r,item,inputs){
    const standard=latestStandard(item.id),y=calc(r.output_quantity,r.output_unit,item.base_unit);
    if(!standard||!inputs||!(y>0))return false;
    const expected=byItem(standard.rows);
    return expected.size===inputs.length&&inputs.every(x=>expected.has(x.itemId)&&
      Math.abs(expected.get(x.itemId)/Number(standard.yield)-x.quantity/y)<1e-7);
  }
  function measurementInputs(r,measurements=[],visited=new Set()){
    if(r.output_quantity==null||!r.inputs?.length||visited.has(r.id)||r.kind==="prep"&&(r.prep_breakdown?.trimmings?.length||Number(r.prep_breakdown?.spoilageG)>0))return null;
    const path=new Set(visited).add(r.id),totals=new Map(),convertedByDensity=new Set();
    for(const i of r.inputs){
      let item=i.source==="stock"?catalog(i.sourceId):null;
      if(i.source==="measurement"){
        const ref=measurements.find(m=>m.id===i.sourceId);
        if(!ref)return null;
        const composition=measurementInputs(ref,measurements,path);
        const matches=data.stock.filter(s=>s.item_type==="semi_finished"&&!s.linked_product_id&&
          normalize(s.name_ru)===normalize(ref.name)&&sameStandard(ref,s,composition));
        if(matches.length===1)item=matches[0];
      }
      if(!item||item.linked_product_id||item.item_type==="finished_good")return null;
      if(i.state==="clean"&&item.item_type==="raw_material"&&!/очищенн|нетто/i.test(item.name_ru.replace(/неочищенн[^ ]*/gi,"")))return null;
      const q=i.baseUnit===item.base_unit?Number(i.baseQuantity):calc(i.quantity,i.unit,item.base_unit);
      if(!(q>0)||!Number.isFinite(q))return null;
      totals.set(item.id,(totals.get(item.id)||0)+q);
      if(Number(i.densityGml)>0&&["l","ml"].includes(item.base_unit)&&["kg","g"].includes(i.unit))convertedByDensity.add(item.id);
    }
    const rows=[...totals].map(([itemId,quantity])=>{
      const exact=roundQty(quantity);
      if(!ledgerQty(exact)&&convertedByDensity.has(itemId))return {itemId,quantity:Math.round(exact*1000)/1000,exactQuantity:exact};
      return {itemId,quantity:exact};
    });
    return rows.every(r=>ledgerQty(r.quantity)&&(!["pcs","portion"].includes(catalog(r.itemId).base_unit)||Number.isInteger(r.quantity)))?rows:null;
  }
  function estimateRecipeCost(rows,area){
    let total=0;
    for(const row of rows){
      const item=catalog(row.itemId),cost=area==="kitchen"?item?.kitchen_cost:item?.unit_cost;
      if(cost==null||!Number.isFinite(Number(cost))||Number(cost)<0)return null;
      total+=Number(cost)*row.quantity;
    }
    return total;
  }
  function approveMeasurement(r,measurements=[],actions=null,preferredId=null){
    if(data.role!=="owner"||pending)return;
    const blueprint=window.ummaRecipeMeasurements?.menuByName?.(r.name);
    if(blueprint&&["variant","combo"].includes(blueprint.kind))return status("Для этой позиции отдельный выпуск не нужен. Используйте карту базового блюда или компоненты комбо.",true);
    const inputs=measurementInputs(r,measurements);
    const box=el("section",null,{className:"owner-card owner-approval"});
    box.append(el("h2","Утверждение техкарты"),el("strong",r.name),
      el("p","Фактический выход: "+displayQty(r.output_quantity,r.output_unit)));
    if(!inputs||!ledgerQty(Number(r.output_quantity))){
      box.append(el("p","Сначала утвердите техкарты использованных заготовок. Для утверждения нужны складские позиции, положительный выход и допустимая точность количества. Замер сохранён; остатки не изменены.",{className:"owner-review"}));
      if(r.kind==="prep"&&(r.prep_breakdown?.trimmings?.length||Number(r.prep_breakdown?.spoilageG)>0))box.append(el("p","Есть пригодные обрезки или порча. Нельзя относить их стоимость только на чистый выход; требуется отдельный учёт этих остатков."));
      for(const i of r.inputs||[])if(i.state==="clean"&&i.source==="stock"&&catalog(i.sourceId)?.item_type==="raw_material"&&!/очищенн|нетто/i.test(product(i.sourceId).replace(/неочищенн[^ ]*/gi,""))){
        box.append(el("p","Для «"+i.name+"» сначала сохраните и утвердите замер очистки (вес до и после), затем в сохранённом составе нажмите «Уточнить состав и склад», заменив связь на очищенную заготовку."));
        if(actions?.measurePrep)box.append(btn("Замерить очистку: "+i.name,()=>{if(actions.measurePrep(i))editor.replaceChildren();},true));
      }
      for(const i of r.inputs||[])if(i.source==="measurement"){
        const ref=measurements.find(m=>m.id===i.sourceId);
        if(ref)box.append(btn("Проверить заготовку: "+ref.name,()=>approveMeasurement(ref,measurements,actions)));
      }
      if(actions?.revise)box.append(btn("Уточнить состав и склад",()=>{if(actions.revise(r))editor.replaceChildren();}));
      box.append(btn("Закрыть",()=>editor.replaceChildren()));editor.replaceChildren(box);editor.scrollIntoView?.({block:"start"});return;
    }
    const sourceArea=inputs.some(i=>catalog(i.itemId)?.item_type==="semi_finished")?"kitchen":"main";
    const estimate=estimateRecipeCost(inputs,sourceArea);
    box.append(el("p",estimate==null?"Расчётная себестоимость появится, когда у всех ингредиентов будет учётная стоимость на выбранном складе.":"Расчётная себестоимость замера: "+vnd.format(estimate)+" · "+vnd.format(estimate/Number(r.output_quantity))+" / "+units[r.output_unit]+". Источник: "+areas[sourceArea],{className:"owner-message"}));
    const defaultType=catalog(preferredId)?.item_type??(r.kind==="portion"||r.kind==="cooking"&&r.output_unit==="portion"?"finished_good":"semi_finished");
    const type=select({semi_finished:"Полуфабрикат — для следующего этапа",finished_good:"Готовая продукция — для продажи"},defaultType);
    const result=el("div",null,{className:"owner-grid"});
    box.append(field("Что получаем после приготовления?",type),result,
      el("h3","Состав на измеренный выход"),table(["Ингредиент / полуфабрикат","Расход"],inputs.map(i=>[product(i.itemId),quantity(i.quantity,i.itemId)+(i.exactQuantity!=null?" (по замеру "+quantity(i.exactQuantity,i.itemId)+")":"")])),
      el("small","Утверждение фиксирует норму. Склад изменится только после фактического выпуска."));
    if(blueprint?.mode==="on_order")box.append(el("p","Готовится по заказу. Утверждение нормы не означает выпуск готовых порций на склад.",{className:"owner-review"}));
    if(inputs.some(i=>i.exactQuantity!=null))box.append(el("p","Пересчёт жидкости по плотности округлён до точности складского учёта (0,001 базовой единицы). Исходный вес в замере не изменён.",{className:"owner-review"}));
    function draw(){
      result.replaceChildren();
      const candidates=data.stock.filter(s=>s.item_type===type.value&&!inputs.some(i=>i.itemId===s.id)&&ledgerQty(calc(r.output_quantity,r.output_unit,s.base_unit))&&
        (!["pcs","portion"].includes(s.base_unit)||Number.isInteger(calc(r.output_quantity,r.output_unit,s.base_unit))));
      const matches=candidates.filter(s=>normalize(s.name_ru)===normalize(r.name));
      const linkedMatches=matches.filter(s=>s.linked_product_id);
      const choice=select(Object.fromEntries(candidates.map(s=>[s.id,s.name_ru+" · "+units[s.base_unit]])),candidates.some(s=>s.id===preferredId)?preferredId:linkedMatches.length===1?linkedMatches[0].id:matches.length===1?matches[0].id:"","Создать или выбрать готовую складскую позицию");
      const detail=el("div",null,{className:"owner-grid"});
      result.append(field("Складская карточка результата",choice),detail);
      const preferredUnit=["g","kg"].includes(r.output_unit)?"kg":["ml","l"].includes(r.output_unit)?"l":r.output_unit;
      const createUnit=ledgerQty(calc(r.output_quantity,r.output_unit,preferredUnit))?preferredUnit:r.output_unit;
      function update(){
        detail.replaceChildren();
        const item=catalog(choice.value);
        if(item){
          const q=calc(r.output_quantity,r.output_unit,item.base_unit);
          detail.append(el("p","Выход по техкарте: "+displayQty(q,item.base_unit)));
          if(sameStandard(r,item,inputs)){
            detail.append(el("p","Этот состав уже утверждён. Повторное утверждение не требуется.",{className:"owner-message"}),
              btn("Готово",()=>editor.replaceChildren(),true));return;
          }
          const submit=btn("Утвердить техкарту",()=>run(()=>post({key:crypto.randomUUID(),payload:{kind:"recipe",source:"manual",lines:[{itemId:item.id,quantity:String(q),unit:item.base_unit}],inputs:inputs.map(i=>({itemId:i.itemId,quantity:String(i.quantity),unit:catalog(i.itemId).base_unit}))}}),"Утверждаем техкарту…"),true);
          detail.append(el("p",latestStandard(item.id)?"Будет создана новая версия техкарты.":"Будет создана первая версия техкарты."),submit);
        }else{
          const name=el("input",null,{value:r.name,maxLength:120});
          const duplicate=data.stock.some(s=>normalize(s.name_ru)===normalize(r.name));
          if(duplicate)detail.append(el("p","В каталоге есть позиция с таким названием. Проверьте тип и единицу, прежде чем создавать новую.",{className:"owner-review"}));
          detail.append(field("Название новой складской карточки",name),el("p","Единица учёта: "+units[createUnit]));
          const matchedMenu=(data.menuLinks||[]).filter(p=>normalize(p.name)===normalize(r.name));
          const links=type.value==="finished_good"&&createUnit==="portion"?select(Object.fromEntries((data.menuLinks||[]).map(p=>[p.id,p.name])),matchedMenu.length===1?matchedMenu[0].id:null,"Без связи с меню"):null;
          if(links&&matchedMenu.length===1)detail.append(el("small","Найдена соответствующая позиция меню — связь подставлена автоматически."));
          if(links)detail.append(field("Блюдо клиентского меню (если есть)",links));
          detail.append(btn("Создать карточку результата",()=>run(async()=>{
            const newName=name.value.trim(),linked=links?.value;
            if(!linked&&(!newName||newName.length>120||data.stock.some(s=>normalize(s.name_ru)===normalize(newName))))throw Error("Выберите существующую позицию или укажите уникальное название.");
            const payload={kind:"item",source:"manual",itemType:type.value,unit:createUnit,name:newName};
            if(linked)payload.productId=linked;
            await post({key:crypto.randomUUID(),payload});
            const created=data.stock.filter(s=>linked?s.linked_product_id===linked:s.item_type===type.value&&s.base_unit===createUnit&&normalize(s.name_ru)===normalize(newName));
            if(created.length===1){approveMeasurement(r,measurements,actions,created[0].id);status("Карточка создана. Подтвердите техкарту; остатки пока не изменены.");}
            else status("Карточка создана. Обновите склад и повторно откройте сохранённый замер.",true);
          },"Создаём складскую карточку…"),true));
        }
      }
      choice.onchange=update;update();
    }
    type.onchange=draw;draw();box.append(btn("Отмена",()=>editor.replaceChildren()));editor.replaceChildren(box);editor.scrollIntoView?.({block:"start"});
  }
   function productionPlanner(){
     const box=el("section",null,{className:"owner-card owner-grid"});
     box.append(el("h3","Приготовить по техкарте"));
     const tools=window.ummaRecipeMeasurements;
     const seen=new Set(),standards=(data.standards||[]).filter(r=>{if(seen.has(r.output_id))return false;seen.add(r.output_id);return catalog(r.output_id)&&Number(r.yield)>0&&r.rows?.length&&r.rows.every(i=>catalog(i.itemId));});
     if(!standards.length||!tools?.scaleRecipeRows){
       box.append(el("p","Нет утверждённых техкарт для производства. Сохраните замер и утвердите его состав у владельца."));
       return box;
     }
     const choice=select(Object.fromEntries(standards.map(r=>[r.id,product(r.output_id)])),"","Выберите блюдо или заготовку");
     const panel=el("div",null,{className:"owner-grid"});box.append(field("Блюдо или полуфабрикат",choice),panel);
     box.openRecipe=id=>{choice.value=id;choice.onchange();box.scrollIntoView?.({block:"start",behavior:"smooth"});};
     choice.onchange=()=>{
       panel.replaceChildren();const r=standards.find(x=>String(x.id)===choice.value);if(!r)return;
       const item=catalog(r.output_id),base=item.base_unit,mass=["g","kg"].includes(base);
       const qty=el("input",null,{type:"text",inputMode:"decimal",value:mass?String(calc(r.yield,base,"kg")):String(r.yield)});
       const unit=select(mass?{kg:"кг",g:"г",portion:"порции"}:{[base]:units[base]||base},mass?"kg":base);
       const portion=el("input",null,{type:"text",inputMode:"decimal",placeholder:"Например, 300"}),portionField=field("Вес одной порции, г",portion);
       const area=select(areas,"kitchen");
       const output=el("div",null,{className:"owner-grid"}),instruction=el("div",null,{className:"owner-grid"});
       panel.append(field("Сколько приготовить",qty),field("Единица",unit),portionField,field("Откуда списывать после выпуска",area),output,instruction);
       // A measurement note is shown only when the result and exact ingredient norms match.
       const location=cafe;
       tools.loadMeasurements?.(location).then(measurements=>{
         if(cafe!==location||choice.value!==String(r.id)||!instruction.isConnected)return;
         const reference=measurements.find(m=>{
           if(!m.notes||normalize(m.name)!==normalize(item.name_ru))return false;
           const y=calc(m.output_quantity,m.output_unit,base),inputs=measurementInputs(m,measurements);
           if(!inputs||!(y>0)||Math.abs(y-Number(r.yield))>1e-6)return false;
           const expected=byItem(r.rows);return expected.size===inputs.length&&inputs.every(x=>expected.has(x.itemId)&&Math.abs(expected.get(x.itemId)-x.quantity)<1e-6);
         });
         if(reference){instruction.append(el("strong","Инструкция вашей кухни"),el("p",reference.notes,{style:"white-space:pre-wrap"}));}
       }).catch(()=>{});
       function draw(){
         portionField.hidden=!(mass&&unit.value==="portion");output.replaceChildren();
         const target=tools.planInBase(qty.value,unit.value,base,portion.value);
         const rows=tools.scaleRecipeRows(r.rows,target,Number(r.yield));
         if(!rows||!ledgerQty(target)||((base==="pcs"||base==="portion")&&!Number.isInteger(target))){output.append(el("p","Укажите допустимое количество выпуска."));return;}
         output.append(el("h3","Подготовить ингредиенты"),table(["Ингредиент","Количество на задание","На единицу выпуска","Остаток"],rows.map(i=>{
           const p=catalog(i.itemId),available=Number(area.value==="kitchen"?p.kitchen:p.quantity);
           return [p.name_ru,quantity(i.quantity,i.itemId),quantity(i.quantity/target,i.itemId),Number.isFinite(available)?quantity(available,i.itemId)+(available<i.quantity?" · недостаточно":""):"—"];
         })),el("h3","Последовательность приготовления"),el("small","Рабочий шаблон. Режимы, время и порядок уточняются по утверждённой инструкции кухни."));
         const steps=el("ol");for(const step of tools.preparationSteps(item.name_ru,""))steps.append(el("li",step));output.append(steps);
         if(rows.some(i=>["pcs","portion"].includes(catalog(i.itemId).base_unit)&&!Number.isInteger(i.quantity)))output.append(el("p","Некоторые ингредиенты рассчитаны дробным количеством штук. При выпуске укажите фактически использованное целое количество либо уточните единицу учёта."));
         if(rows.some(i=>!ledgerQty(i.quantity)))output.append(el("p","Норма содержит доли складской единицы. В форме выпуска количество округлено до допустимой точности; обязательно проверьте фактический расход."));
         const missing=rows.filter(i=>Number(area.value==="kitchen"?catalog(i.itemId).kitchen:catalog(i.itemId).quantity)<i.quantity);
         if(data.role!=="kitchen"){
           const cost=estimateRecipeCost(rows,area.value);
           output.append(el("p",cost==null?"Расчётная себестоимость: не все ингредиенты оценены. После выпуска стоимость берётся из складского движения.":"Расчётная сырьевая себестоимость: "+vnd.format(cost)+" · "+vnd.format(cost/target)+" / "+(units[base]||base),{className:"owner-message"}));
         }
         if(missing.length)output.append(el("p","Не хватает на выбранном складе: "+missing.map(i=>product(i.itemId)).join(", ")+". Сначала приготовьте заготовки или переместите ингредиенты на кухню.",{className:"owner-review"}));
         if(tools.menuByName?.(item.name_ru)?.mode==="on_order"){
           output.append(el("p","Блюдо готовится по заказу. Здесь можно рассчитать расход; не оформляйте выпуск готовых порций в остатки. Учёт расхода при продаже обслуживается отдельной логикой.",{className:"owner-message"}));return;
         }
         const start=btn("Начать приготовление",()=>{
           if(editor.firstChild&&!confirm("Закрыть незавершённую форму?"))return;
           openManual("production",{question:"План по утверждённой техкарте. После приготовления внесите фактическое количество выпуска и расход; только затем подтвердите проведение.",inputArea:area.value,plannedQuantity:target,standardId:r.id,lines:[{itemId:r.output_id,quantity:target}],inputs:rows.map(i=>({itemId:i.itemId,quantity:ledgerQty(i.quantity)?i.quantity:Math.round(i.quantity*1000)/1000}))});
         },true);
         start.disabled=missing.length>0;output.append(start);
       }
       qty.oninput=portion.oninput=draw;unit.onchange=area.onchange=draw;draw();
     };
     return box;
   }
  // Management costing is an estimate, not a stock posting or an accounting entry.
  function recipeCostPanel(){
    const box=el("section",null,{className:"owner-card owner-cost-panel"});
    const list=el("div",null,{className:"owner-cost-list"}), hint=el("p","Загрузка сохранённых замеров…",{role:"status"});
    const search=el("input",null,{type:"search",placeholder:"Название блюда, теста или заготовки"});
    const filter=select({all:"Все позиции",priced:"Есть расчёт сырья",missing:"Требуют данных"},"all");
    const area=select({main:"Основной склад",kitchen:"Центральная кухня"},"main");
    const controls=el("div",null,{className:"owner-cost-controls"});
    controls.append(field("Найти",search),field("Статус",filter),field("Источник цен",area));
    const more=btn("Показать ещё",()=>{limit+=10;draw();});
    box.append(el("h2","Себестоимость продукции"),el("p","Сырьё → с оплатой труда → производственная → расчётная прибыль. Цены берутся из выбранного склада; затраты на единицу вводятся для предварительной калькуляции."),controls,hint,list,more);
    const stock=data.stock||[], menu=data.menuLinks||[], standards=data.standards||[];
    const standardById=new Map();for(const r of standards)if(!standardById.has(r.output_id))standardById.set(r.output_id,r);
    let measurements=[],limit=10,loaded=false;
    const drafts=new Map();
    const keyName=n=>normalize(n);
    const valid=v=>v!=null&&String(v).trim()!==""&&Number.isFinite(Number(v))&&Number(v)>=0;
    const unitCost=id=>{const item=stock.find(s=>s.id===id);const v=area.value==="kitchen"?item?.kitchen_cost:item?.unit_cost;return valid(v)?Number(v):null;};
    const scaleUnit=(unit)=>unit==="g"?[1000,"kg"]:unit==="ml"?[1000,"l"]:[1,unit];
    function makeRows(rows){
      return rows.map(r=>{
        const item=stock.find(s=>s.id===r.itemId),cost=unitCost(r.itemId),q=Number(r.quantity);
        return {name:item?.name_ru||"Не привязан ингредиент",qty:q,unit:item?.base_unit||"",cost,total:cost!=null&&q>0?cost*q:null};
      });
    }
    function measuredRows(m){
      return (m.inputs||[]).map(r=>{
        const item=r.source==="stock"?stock.find(s=>s.id===r.sourceId):null;
        const qty=Number(r.baseQuantity),cost=item&&r.baseUnit===item.base_unit?unitCost(item.id):null;
        return {name:r.name||item?.name_ru||"Ингредиент",qty,unit:r.baseUnit||r.unit,cost,total:cost!=null&&qty>0?qty*cost:null};
      });
    }
    function prepare(){
      const rows=[],seen=new Set(),byName=new Map();
      for(const m of measurements)if(!byName.has(keyName(m.name)))byName.set(keyName(m.name),m);
      const add=(name,item,m)=>{
        const key=keyName(name);if(seen.has(key))return;seen.add(key);
        const r=item&&standardById.get(item.id);
        const inputs=r?makeRows(r.rows||[]):m?measuredRows(m):[];
        const out=Number(r?r.yield:m?.output_quantity),unit=r?item.base_unit:m?.output_unit;
        const [mult,u]=scaleUnit(unit);
        const total=inputs.length&&inputs.every(i=>i.total!=null)?inputs.reduce((sum,i)=>sum+i.total,0):null;
        const raw=total!=null&&out>0?total/out*mult:null;
        const state=r?"Утверждённая карта":m?(out>0?"Замер · предварительно":"Замер · нет выхода"):"Нет утверждённой карты";
        rows.push({name,key,inputs,out,unit,u,raw,total,state});
      };
      for(const m of menu){
        const item=stock.find(s=>s.linked_product_id===m.id&&s.item_type==="finished_good");
        add(m.name,item,byName.get(keyName(m.name)));
      }
      for(const item of stock.filter(s=>standardById.has(s.id)))add(item.name_ru,item,byName.get(keyName(item.name_ru)));
      for(const m of measurements)add(m.name,stock.find(s=>keyName(s.name_ru)===keyName(m.name)),m);
      return rows.sort((a,b)=>a.name.localeCompare(b.name,"ru"));
    }
    function card(r){
      const d=el("details",null,{className:"owner-cost-item"});
      const title=el("span");title.append(el("strong",r.name),el("small",r.state));
      const amount=el("b",r.raw==null?"Нет оценки":vnd.format(r.raw)+" / "+(units[r.u]||r.u||"ед."));
      const summary=el("summary");summary.append(title,amount);d.append(summary);
      if(r.inputs.length){
        d.append(el("p",r.out>0?"Выход карты: "+displayQty(r.out,r.unit):"Нужно подтвердить фактический выход."),
          table(["Ингредиент","Количество","Цена за ед.","Сумма"],r.inputs.map(i=>[i.name,Number.isFinite(i.qty)?displayQty(i.qty,i.unit):"—",i.cost==null?"—":vnd.format(i.cost),i.total==null?"—":vnd.format(i.total)])));
      }else d.append(el("p","Добавьте или утвердите состав в разделе технологических карт ниже."));
      if(r.raw==null){d.append(el("p","Себестоимость не определена: заполните цены, складские связи и выход. Неизвестные затраты не считаются нулевыми."));return d;}
      const model=drafts.get(r.key)||{};drafts.set(r.key,model);
      const form=el("div",null,{className:"owner-cost-controls"}),out=el("dl",null,{className:"owner-cost-totals"});
      const inputs={};
      const costs=[["labor","Оплата труда"],["overhead","Производственные накладные"],["selling","Продажа и управление"],["tax","Налоги и прочие расходы"],["price","Цена реализации без НДС"]];
      const unit=units[r.u]||r.u||"ед.";
      const calcLine=(label,value)=>{const row=el("div");row.append(el("dt",label),el("dd",value==null?"—":vnd.format(value)));return row;};
      function calcValues(){
        const val=key=>valid(inputs[key].value)?Number(inputs[key].value):null;
        const labor=val("labor"),overhead=val("overhead"),selling=val("selling"),tax=val("tax"),price=val("price");
        const direct=labor==null?null:r.raw+labor,production=direct==null||overhead==null?null:direct+overhead;
        const profit=production==null||selling==null||tax==null||price==null?null:price-production-selling-tax;
        out.replaceChildren(calcLine("1. Сырьевая",r.raw),calcLine("2. С учётом оплаты труда",direct),calcLine("3. Производственная",production),calcLine("Расчётная чистая прибыль",profit));
        if(profit!=null&&price>0)out.append(calcLine("Полная расчётная себестоимость",production+selling+tax),el("small","Рентабельность продаж: "+(100*profit/price).toFixed(1)+"%"));
      }
      for(const [key,label] of costs){
        const input=number(model[key],"any");inputs[key]=input;input.placeholder="Укажите сумму, ₫";input.oninput=()=>{model[key]=input.value;calcValues();};
        form.append(field(label+" / "+unit,input));
      }
      d.append(el("p","Введите распределённые суммы в ₫ на "+unit+". Ноль указывайте явно, если расхода нет. Не включайте закупки или зарплату повторно."),form,out,el("small","Калькуляция на экране, без проведения и сохранения в бухгалтерском учёте. Фактическая чистая прибыль определяется по закрытому периоду."));calcValues();return d;
    }
    function draw(){
      const all=prepare(),q=keyName(search.value);
      const rows=all.filter(r=>r.key.includes(q)&&(filter.value==="all"||(filter.value==="priced"?r.raw!=null:r.raw==null)));
      const open=new Set([...list.querySelectorAll("details[open]")].map(d=>d.dataset.key));
      list.replaceChildren(...rows.slice(0,limit).map(r=>{const d=card(r);d.dataset.key=r.key;d.open=open.has(r.key);return d;}));
      hint.textContent=all.length+" позиций · "+all.filter(r=>r.raw!=null).length+" с оценкой сырья · "+all.filter(r=>r.raw==null).length+" требуют данных"+(loaded?"":" · замеры не загружены");
      more.hidden=rows.length<=limit;
      if(!rows.length)list.append(el("p","Нет позиций по фильтру."));
    }
    search.oninput=filter.onchange=area.onchange=()=>{limit=10;draw();};draw();
    if(window.ummaRecipeMeasurements?.loadMeasurements)window.ummaRecipeMeasurements.loadMeasurements(cafe).then(rows=>{if(!Array.isArray(rows))throw Error("Неверный ответ");measurements=rows;loaded=true;draw();}).catch(()=>{hint.textContent+=" · не удалось получить замеры";});
    return box;
  }

   function recipePanel(){
    const box=el("section",null,{className:"owner-card"});
    if(data.role==="owner")box.append(recipeCostPanel());
    const planner=productionPlanner();
    if(document.body.classList.contains("work-owner")){
      const planning=el("details",null,{className:"owner-card"});
      planning.append(el("summary","Приготовить по утверждённой техкарте"),planner);
      const openRecipe=planner.openRecipe;
      if(openRecipe)planner.openRecipe=id=>{planning.open=true;openRecipe(id);};
      box.append(planning);
    }else box.append(planner);
     if(window.ummaRecipeMeasurements && ["owner","manager","kitchen"].includes(data.role)) window.ummaRecipeMeasurements.mount(box,{locationId:cafe,catalog:data.stock||[],menuLinks:data.menuLinks||[],standards:data.standards||[],onApprove:data.role==="owner"?approveMeasurement:null,canApprove:(r,measurements)=>Boolean(measurementInputs(r,measurements))});
    if(data.role==="owner") box.append(btn("Задать техкарту вручную",()=>openManual("recipe"),true));
    const standards=data.standards || [];
    if(!standards.length) box.append(el("p","Техкарт пока нет. Можно задать состав вручную или взять за основу фактическую партию из раздела «Производство»."));
    const seen=new Set();
    for(const r of standards){
      const card=el("details",null,{className:"owner-batch"});
      card.append(el("summary",product(r.output_id)+" · версия "+r.version+(seen.has(r.output_id) ? "" : " · действующая")));
      const current=!seen.has(r.output_id);seen.add(r.output_id);
      if(current&&planner.openRecipe)card.append(btn("Приготовить",()=>planner.openRecipe(r.id),true));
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
    if(document.body.classList.contains("work-owner")){
      const invoices=root.querySelector("[data-owner-invoices]");
      if(invoices){
        const actions=el("div",null,{className:"owner-actions"});
        for(const action of invoices.querySelectorAll("button"))actions.append(btn(action.textContent,()=>action.click()));
        box.append(actions);
      }
    }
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

  function dailyProductionPanel(){
    const box=el("section",null,{className:"owner-card"});
    box.append(el("h2","Выпуск кухни по дням"));
    const range=select(warehousePeriods,String(data.days));
    const date=el("input",null,{type:"date",value:selectedDay,max:today()});
    const change=(day,days=Number(range.value))=>run(async()=>{await refresh(days,day);status("");});
    date.onchange=()=>change(date.value);range.onchange=()=>change("");
    const filters=el("div",null,{className:"owner-actions"});
    filters.append(field("Период",range),field("Дата",date),btn("Сегодня",()=>change(today())),btn("Все даты периода",()=>change("")));
    box.append(filters);
    if(!Array.isArray(data.productionReport)){
      box.append(el("p","Отчёт пока недоступен. Обновите данные."));return box;
    }
    const groups=new Map();
    for(const row of data.productionReport){
      if(!groups.has(row.day))groups.set(row.day,[]);
      groups.get(row.day).push(row);
    }
    const sum=(rows,key)=>rows.reduce((n,r)=>n+Number(r[key]||0),0);
    const fmt=n=>formatNumber.format(Math.round(n*1000)/1000);
    const qty=(r,key)=>Number(r[key])>0 ? (r.pieces?fmt(Number(r[key])*Number(r.pieces))+" шт.":fmt(Number(r[key]))+" порц.") : "—";
    const all=data.productionReport;
    box.append(el("p","Подтверждено: "+fmt(sum(all,"confirmed"))+" порций · Автоматически: "+fmt(sum(all,"scheduled"))+" порций · Пересчёты: "+fmt(sum(all,"corrections"))+" зап."),
      el("small","Порции в итогах — эквивалент стандартной позиции меню. Пересчёты остатков не считаются выпуском; автоматические партии не подтверждают фактическую готовность."));
    const days=selectedDay?[selectedDay]:Array.from({length:data.days},(_,i)=>{
      const d=new Date(today()+"T12:00:00Z");d.setUTCDate(d.getUTCDate()-i);return d.toISOString().slice(0,10);
    });
    for(const day of days){
      const rows=groups.get(day)||[];
      const confirmed=sum(rows,"confirmed"),scheduled=sum(rows,"scheduled"),corrections=sum(rows,"corrections");
      const card=el("details",null,{className:"owner-batch",open:day===today()||!!selectedDay});
      card.append(el("summary",dayLabel(day)+" · "+(confirmed?fmt(confirmed)+" порц. подтверждено":"выпуск не зафиксирован")+(scheduled?" · "+fmt(scheduled)+" авто":"")+(corrections?" · "+corrections+" пересч.":"")));
      if(rows.length)card.append(table(["Блюдо","Добавлено","Авто","Пересчёты"],rows.map(r=>[r.name,qty(r,"confirmed"),qty(r,"scheduled"),Number(r.corrections)||"—"])));
      else card.append(el("p","За этот день нет записей добавления продукции."));
      box.append(card);
    }
    box.append(el("small","История до введения явного добавления партий может быть неполной. Не зафиксированный выпуск не означает, что кухня ничего не приготовила."));
    return box;
  }

  function historyPanel(batchesOnly=false){
    const box=el("section",null,{className:"owner-card"});
    if(batchesOnly) box.append(productionPlanner(),btn("Записать выпуск вручную",()=>openManual("production",{inputArea:"kitchen",inputs:[]}),true));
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
  function render(){
    if(data?.role==="kitchen" && ["purchases","suppliers"].includes(activeTab)) activeTab="ingredients";
    for(const button of nav.querySelectorAll("[data-warehouse-tab]")){
      button.hidden=["purchases","suppliers"].includes(button.dataset.warehouseTab) && (!data || data.role==="kitchen");
      button.setAttribute("aria-pressed",String(button.dataset.warehouseTab===activeTab));
    }
    if(document.body.classList.contains('work-owner')&&root.closest('#webIngredients')){
      const heading=root.querySelector('#ingredientTitle');
      if(heading)heading.textContent={ingredients:'Сырьё',purchases:'Закупки',recipes:'Технологические карты',batches:'Производство',finished:'Готовая продукция',suppliers:'Поставщики',journal:'История склада'}[activeTab]||'Отделы';
      root.dataset.ownerDepartment=activeTab;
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
    if(root.dataset.ownerDepartment && ['purchases','suppliers','ingredients','finished','journal'].includes(activeTab)){
      const quick=el('div',null,{className:'owner-dept-local'});
      const target=activeTab==='purchases'?'suppliers':activeTab==='suppliers'?'purchases':activeTab==='journal'?'ingredients':'journal';
      const label={suppliers:'Поставщики',purchases:'К закупкам',ingredients:'К сырью',journal:'История движений'}[target];
      quick.append(btn(label+' →',()=>nav.querySelector('[data-warehouse-tab="'+target+'"]')?.click()));
      stats.append(quick);
    }
    if(activeTab==="ingredients" || activeTab==="finished"){
      stats.append(stockPanel());
      if(activeTab==="ingredients" && data.role==="owner"){
        if(document.body.classList.contains("work-owner")){
          const advanced=el("details",null,{className:"owner-card"});
          advanced.append(el("summary","Дополнительно · стартовые остатки и настройка учёта"),openingReviewPanel());
          stats.append(advanced);
        }else stats.append(openingReviewPanel());
      }
    }
    else if(activeTab==="purchases") stats.append(purchasesPanel());
    else if(activeTab==="recipes") stats.append(recipePanel());
    else if(activeTab==="suppliers") stats.append(supplierPanel());
    else {
      if(activeTab==="batches" && data.role==="owner") stats.append(dailyProductionPanel());
      stats.append(historyPanel(activeTab==="batches"));
    }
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
    if((data.role==="kitchen" && ["purchase","count"].includes(draft.kind)) || (data.role!=="owner" && ["recipe","mode","item","reorder"].includes(draft.kind))) return status("Проведение доступно владельцу и менеджеру",true);
    const form=el("form",null,{className:"owner-card"});
    const kind=draft.kind;
    const key=crypto.randomUUID();
    form.append(el("h2",operations[kind]),el("p","Черновик · ничего не проведено. Проверьте каждую позицию, единицу, количество и место хранения."));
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
      control("inputArea","Откуда списать ингредиенты",select(areas,draft.inputArea || "kitchen"));
      control("plannedQuantity","План выпуска (если есть)",number(draft.plannedQuantity));
      control("usageBasis","Расход ингредиентов",select({actual:"Указать фактический расход",unknown:"Записать только выпуск"},draft.usageBasis || "actual"));
    }
    if(kind==="purchase"){
      group.append(el("p","Получатель: склад сырья. Для передачи в производство оформите отдельное перемещение."));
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
    if(["transfer","return","waste"].includes(kind)) control("area",kind==="transfer" ? "Направление перемещения" : "Место хранения",select(kind==="transfer"?{main:"Склад сырья → центральная кухня",kitchen:"Центральная кухня → склад сырья"}:areas,draft.area || "main"));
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
      part.append(field(ingredient ? "Ингредиент" : production ? "Результат приготовления" : "Позиция",item),field(production && !ingredient ? (kind==="recipe" ? "Выход по техкарте" : "Фактический выпуск") : "Количество",qty),field("Единица",unit));
      if(kind==="count"){part.append(field("Место",place),current);countLabel();}
      if(kind==="transfer"){
        const showAvailable=()=>{const position=catalog(item.value);current.textContent=position?"Остаток в месте отправления: "+quantity(fields.area.value==="kitchen"?position.kitchen:position.quantity,position.id):"";};
        item.addEventListener("change",showAvailable);fields.area.addEventListener("change",showAvailable);part.append(current);showAvailable();
      }
      if(price){price.required=true;part.append(field("Цена за выбранную единицу, VND",price),field("Сумма по накладной, VND",total));}
      if(draft.full) {item.disabled=true;unit.disabled=true;place.disabled=true;}
      if(kind==="production"&&draft.standardId&&!ingredient){item.disabled=true;unit.disabled=true;}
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
        if(kind==="production"&&data.role!=="kitchen"){
          const cost=estimateRecipeCost(inputs,fields.inputArea.value);
          preview.append(el("p",cost==null?"Себестоимость не определена: проверьте оценку ингредиентов.":"Предварительная себестоимость фактического расхода: "+vnd.format(cost)+" · "+vnd.format(cost/output)+" за единицу"));
        }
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
    const confirmed=el("input",null,{type:"checkbox",required:true});
    form.append(field(kind==="recipe" ? "Утверждаю состав" : "Проверил позиции и подтверждаю проведение",
      confirmed),el("button",kind==="recipe"?"Утвердить техкарту":"Провести",{type:"submit",className:"owner-primary"}),
      btn("Отмена",()=>{if(!busy) editor.replaceChildren();}));
    form.onsubmit=e=>{
      e.preventDefault();
      if(!confirmed.checked || !form.reportValidity()) return status("Проверьте и подтвердите черновик",true);
      const payload={kind,source:draft.source};
      if(draft.hash) payload.hash=draft.hash;
      if(kind==="production") payload.standardId=draft.standardId??(data.standards || []).find(r=>r.output_id===rows[0].item.value)?.id ?? null;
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
      button.textContent="Запись через сервер";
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
    const initialSection=new URLSearchParams(window.location.search).get("section");
    const ownerLayout=document.body.classList.contains("work-owner");
    if(Object.hasOwn(tabs,initialSection) && (ownerLayout || ["purchases","recipes"].includes(initialSection))) activeTab=initialSection;
    title.append(el("h1",embedded?(ownerLayout?({ingredients:"Сырьё",purchases:"Закупки",recipes:"Технологические карты",batches:"Производство",finished:"Готовая продукция",suppliers:"Поставщики",journal:"История склада"}[activeTab]||"Отделы"):"Склад кафе · UMMA AI"):"UMMA AI",{id:"ingredientTitle"}));
    if(!embedded) title.append(el("a","В рабочий кабинет",{href:"staff.html?work=stock"}));
    if(embedded&&ownerLayout) {
      const back=el('button','‹ Все отделы',{type:'button',className:'owner-dept-back'});
      back.onclick=()=>{if(busy||recording||recognition)return;if(editor?.firstChild&&!window.confirm('Закрыть незавершённую форму?'))return;document.querySelector('[data-web-tab=stock]')?.click();};
      title.prepend(back);
    }
    root.append(title);
    if(!venues.length){root.append(el("p","Нет доступа к складу кафе"));return;}
    const location=select(Object.fromEntries(venues.map(v=>[v.id,v.name])));
    const requestedLocation=new URLSearchParams(window.location.search).get("location");
    if(venues.some(v=>v.id===requestedLocation))location.value=requestedLocation;
    if(venues.length>1) title.append(field("Кафе",location));
    title.append(btn("Обновить",()=>run(async()=>{await refresh();status("");})));
    nav=el("nav",null,{className:"owner-tabs"});nav.setAttribute("aria-label","Разделы склада");
    const other=el("details");other.dataset.warehouseMore="";
    const otherButtons=el("div",null,{className:"owner-actions"});
    other.append(el("summary","Дополнительно · поставщики и история"),otherButtons);
    const tabEntries=ownerLayout?["ingredients","purchases","recipes","batches","finished","suppliers","journal"].map(id=>[id,tabs[id]]):Object.entries(tabs);
    for(const [id,name] of tabEntries){
      const button=btn(ownerLayout&&id==="ingredients"?"Сырьё":name,()=>{
        if(busy || recording || recognition || !data || activeTab===id) return;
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
      if(ownerLayout && ["suppliers","journal"].includes(id))otherButtons.append(button);
      else nav.append(button);
    }
    if(ownerLayout){
      other.open=["suppliers","journal"].includes(activeTab);
      nav.append(other);
    }
    const panel=el("details",null,{className:"owner-card owner-assistant"});
    panel.append(el("summary","UMMA AI · сказать или написать"),el("p","Скажите, что поступило или приготовлено. Проверьте распознанную запись и подтвердите черновик. Ручной учёт остаётся доступен."));
    panel.open=!embedded || root.dataset.aiOnStart==="true";
    panel.dataset.ummaAiAssistant="";
    const voice=el("div",null,{className:"owner-actions"});
    const command=el("textarea",null,{required:true,maxLength:4000,placeholder:"Приготовили двадцать мантов / Поступило 5 кг риса по 25 000 VND за кг"});
    const lang=select({ru:"Русский",vi:"Tiếng Việt",en:"English"},"ru");
    const speech=window.SpeechRecognition || window.webkitSpeechRecognition;
    const media=!!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder;
    const mic=btn("Записать голос",()=>{
      if(busy || recording) return;
      if(recognition){recognition.stop();return;}
      if(!speech) return;
      const instance=new speech();
      recognition=instance;
      instance.lang={ru:"ru-RU",vi:"vi-VN",en:"en-US"}[lang.value];
      instance.continuous=false;
      instance.interimResults=false;
      instance.onresult=event=>{
        const result=Array.from(event.results).map(r=>r[0].transcript).join(" ").slice(0,4000);
        command.value=transcript=result;
        status("Проверьте распознанный текст и нажмите «Разобрать»");
      };
      instance.onerror=()=>status("Распознавание браузером недоступно. Напишите команду или используйте ручную форму.",true);
      instance.onend=()=>{recognition=null;mic.textContent="Записать голос";};
      try{instance.start();mic.textContent="Остановить запись";status("Запись речи");}
      catch{recognition=null;mic.textContent="Записать голос";status("Не удалось открыть микрофон",true);}
    },true);
    mic.disabled=!speech;
    const serverMic=btn("Запись через сервер",()=>{
      if(!busy && !recognition) record(serverMic,lang.value,command).catch(error=>status(error.name==="NotAllowedError" ? "Разрешите доступ к микрофону" : error.message,true));
    });
    serverMic.hidden=!media;
    voice.append(mic,field("Язык записи",lang),serverMic,
      el("small",speech?"Распознавание речи браузером может использовать службу браузера; UMMA не добавляет подписку. Серверная запись использует существующий лимит распознавания.":"Распознавание браузером недоступно. Введите текст; серверная запись при наличии микрофона использует существующий лимит."));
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
    const advanced=btn("Расширенный AI-разбор",()=>interpretCommand(true));
    const reset=btn("Новая команда",()=>{if(busy||recording||recognition||pending)return;
      if(editor.firstChild && !window.confirm("Закрыть незавершённую форму?"))return;
      editor.replaceChildren();question="";transcript="";command.value="";status("");});
    form.append(field("Команда или вопрос",command),el("button","Разобрать",{type:"submit",className:"owner-primary"}),advanced,reset,
      el("small","Обычный разбор типовых фраз выполняется без запроса к AI API. Расширенный разбор использует действующий серверный лимит, если он доступен."));
    function interpretCommand(useServer=false){
      if(recording || recognition || busy || !data) return;
      if(pending) return status("Сначала проверьте предыдущую операцию",true);
      const text=command.value.trim();
      if(!text) return status("Скажите или введите команду",true);
      if(editor.firstChild && !window.confirm("Закрыть незавершённую форму?")) return;
      editor.replaceChildren();
      const source=text===transcript?"voice":"text";
      if(!useServer){
        const local=window.ummaAiDraft?.parse(text,data.stock,data.role);
        if(!local) return status("Уточните вид операции, количество и позицию. Откройте ручную форму или выберите расширенный разбор.",true);
        if(local.draft){local.draft.source=source;open(local.draft);}
        status(local.question || local.draft?.question || "Черновик готов. Проверьте и подтвердите.");
        return;
      }
      run(async()=>{
        const context=question ? question+"\nУточнение: "+text : text;
        if(context.length>4000) return status("Слишком длинная команда. Начните новую.",true);
        const interpreted=await request("interpret",{text:context,source});
        status(interpreted.answer || interpreted.question || interpreted.draft?.question || "");
        if(interpreted.draft) open(interpreted.draft);
        if(interpreted.question || interpreted.draft?.question){question=context;command.value="";}else question="";
      },"Разбор команды…");
    }
    form.onsubmit=e=>{e.preventDefault();interpretCommand();};
    info=el("p",null,{className:"owner-message"});info.setAttribute("role","status");
    pendingPanel=el("div");editor=el("div");stats=el("div",null,{className:"owner-grid"});
    panel.append(voice,invoices,form);
    if(ownerLayout&&embedded)root.append(nav,info,pendingPanel,panel,editor,stats);
    else root.append(info,pendingPanel,panel,editor,nav,stats);
    function venue(){
      cafe=location.value;data=null;supplierData=null;question="";query="";
      if(activeTab==="suppliers" && !ownerLayout) activeTab="ingredients";
      purchaseFilters.supplier="all";purchaseFilters.query="";
      editor.replaceChildren();stats.replaceChildren();invoices.hidden=true;
      try{pending=JSON.parse(sessionStorage.getItem(pendingKey()) || "null");}catch{pending=null;}
      showPending();
      run(async()=>{await refresh();if(activeTab==="suppliers"&&data.role!=="kitchen")await loadSuppliers();status("");});
    }
    location.onchange=()=>{if(busy || recording || recognition) location.value=cafe;else venue();};
    venue();
  }
  document.addEventListener("umma:owner-manager-open",init);
  document.addEventListener("umma:owner-manager-assistant-open",()=>{
    if(!root?.ummaLocations?.length)return;
    init();const panel=root.querySelector("[data-umma-ai-assistant]");if(!panel)return;
    panel.open=true;panel.scrollIntoView?.({block:"start"});panel.querySelector("textarea")?.focus();
  });
  document.addEventListener("umma:staff-tab",event=>{
    if(event.detail!=="stock" || !root?.ummaLocations) return;
    if(!root.dataset.initialized) init();
    else if(!editor?.firstChild && !pending) run(async()=>{await refresh();status("");});
  });
  if(root?.ummaLocations && !root.closest("#webIngredients")?.hidden) init();
})();


