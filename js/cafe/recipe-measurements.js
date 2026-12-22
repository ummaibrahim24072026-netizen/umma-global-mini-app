/* Staff measurement workbook. Records observations only; never posts inventory. */
(()=>{
"use strict";
const API="https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-recipe-measurements";
const kinds={prep:"Очистка / обработка",dough:"Тесто",filling:"Начинка",forming:"Формовка",cooking:"Приготовление",portion:"Комплектация",other:"Другая заготовка"};
const units={kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порц."};
const states={neutral:"Без уточнения",raw:"Неочищенное / брутто",clean:"Очищенное / нетто",prepared:"Готовая заготовка"};
const templates={
 "onion":["prep","Лук очищенный","kg",[["Лук репчатый","kg","raw"]]],
 "carrot":["prep","Морковь очищенная","kg",[["Морковь","kg","raw"]]],
 "potato":["prep","Картофель очищенный","kg",[["Картофель","kg","raw"]]],
 "beet":["prep","Свёкла очищенная","kg",[["Свёкла","kg","raw"]]],
 "vegetable":["prep","Овощ очищенный","kg",[["","kg","raw"]]],
 "meat-trim":["prep","Мясо после обработки","kg",[["","kg","raw"]]],
 "manti-dough":["dough","Тесто для мантов","kg",[["Мука","kg"],["Вода","l"],["Соль","g"],["Яйца","pcs"]]],
 "samsa-dough":["dough","Тесто для самсы","kg",[["Мука","kg"],["Вода","l"],["Соль","g"],["Яйца","pcs"],["Масло","g"]]],
 "manti-beef":["filling","Начинка для мантов с говядиной","kg",[["Говядина","kg"],["Лук очищенный","kg","clean"],["Соль","g"],["Перец чёрный","g"]]],
 "manti-lamb":["filling","Начинка для мантов с бараниной","kg",[["Баранина","kg"],["Лук очищенный","kg","clean"],["Соль","g"],["Перец чёрный","g"]]],
 "samsa-beef":["filling","Начинка для самсы с говядиной","kg",[["Говядина","kg"],["Лук очищенный","kg","clean"],["Соль","g"],["Специи","g"]]],
 "samsa-lamb":["filling","Начинка для самсы с бараниной","kg",[["Баранина","kg"],["Лук очищенный","kg","clean"],["Соль","g"],["Специи","g"]]],
 "samsa-chicken":["filling","Начинка для самсы с курицей","kg",[["Курица","kg"],["Лук очищенный","kg","clean"],["Соль","g"],["Специи","g"]]],
 "forming-manti":["forming","Манты с говядиной — сырые","pcs",[["Тесто для мантов","g","prepared"],["Начинка для мантов с говядиной","g","prepared"]]],
 "forming-samsa":["forming","Самса — сырая","pcs",[["Тесто для самсы","g","prepared"],["Начинка для самсы","g","prepared"]]],
 "cooking":["cooking","Готовые манты","pcs",[["Манты сырые","pcs","prepared"]]],
 "portion":["portion","Порция мантов","portion",[["Манты готовые","pcs","prepared"],["Соус","g","prepared"]]],
 "other":["other","","kg",[]]
};
// Photos already used by UMMA Market; a representative flour photo is public domain.
const localPhotoRules=[
 [/мук/i,"https://upload.wikimedia.org/wikipedia/commons/thumb/c/c6/Mj%C3%B8l.jpg/330px-Mj%C3%B8l.jpg"],
 [/голяшк/i,"assets/market/beef-shank-acc.webp"],[/говядин/i,"assets/market/beef-shoulder-midfield.webp"],[/баранин|ягн[её]н/i,"assets/market/lamb-leg-kiewa.webp"],[/куриц|курин|куроч/i,"assets/market/chicken-fillet.webp"],[/яйц/i,"assets/market/eggs-happy-price.webp"],
 [/болгарский перец/i,"assets/market/vegetables/red-bell-pepper.jpg"],[/перец/i,"assets/market/pepper-vipep.webp"],[/соль/i,"assets/market/salt-viet-salt.webp"],[/сахар/i,"assets/market/sugar-bien-hoa.webp"],[/лук/i,"assets/market/vegetables/onion.jpg"],[/морков/i,"assets/market/vegetables/carrot.jpg"],[/картоф/i,"assets/market/vegetables/potato.jpg"],[/св[её]кл/i,"assets/market/vegetables/beetroot.jpg"],[/огур/i,"assets/market/vegetables/cucumber.jpg"],[/чеснок/i,"assets/market/vegetables/garlic.jpg"],[/капуст/i,"assets/market/vegetables/white-cabbage.jpg"],[/помидор/i,"assets/market/vegetables/tomato.jpg"],[/моцарел/i,"assets/market/mozzarella-alba.webp"],[/масло сливоч/i,"assets/market/butter-anchor.webp"]];
const photo=(name,url)=>{
 const box=el("span",null,{className:"recipe-thumb"});
 const src=(typeof url==="string"&&/^https:\/\//i.test(url)?url:null)||localPhotoRules.find(([rule])=>rule.test(name||""))?.[1];
 if(src){const img=el("img",null,{src,alt:"",loading:"lazy",decoding:"async",referrerPolicy:"no-referrer"});img.onerror=()=>{img.remove();box.textContent="Фото нет";};box.append(img);}else box.textContent="Фото нет";
 return box;
};
const compatible=(base,name)=>base==="kg"||base==="g"?["kg","g"]:base==="l"||base==="ml"?["l","ml"]:base==="pcs"&&/вода.*19\s*л/i.test(name)?["pcs","l","ml"]:[base];
const normalized=s=>String(s||"").toLowerCase().replaceAll("ё","е").replace(/[^а-яa-z0-9]+/gi," ").trim();
const el=(tag,text,props={})=>{const n=Object.assign(document.createElement(tag),props);if(text!=null)n.textContent=text;return n;};
const btn=(text,fn,primary=false)=>el("button",text,{type:"button",onclick:fn,className:primary?"owner-primary":""});
const field=(title,node)=>{let l=el("label",title);l.append(node);return l;};
const select=(opts,value)=>{const s=el("select");for(const [v,t] of Object.entries(opts))s.append(el("option",t,{value:v}));s.value=value;return s;};
const input=(value,props={})=>el("input",null,{value:value??"",...props});
const number=(value)=>input(value,{type:"number",min:"0.000001",step:"any",inputMode:"decimal"});
const fmt=v=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3}).format(Number(v));
const date=v=>new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"}).format(new Date(v));
const grams=(n,u)=>u==="kg"?Number(n)*1000:u==="g"?Number(n):NaN;
const freshLosses=()=>({wasteMethod:"calculated",wasteKg:"",spoilageKg:"",spoilageReason:"",trimmings:[]});
const fresh=key=>{const [kind,name,outputUnit,rows]=templates[key]||templates.other;return {id:crypto.randomUUID(),kind,name,outputUnit,outputQuantity:"",outputWeightG:"",notes:"",prepLosses:freshLosses(),inputs:rows.map(([name,unit,state])=>({name,unit,state:state||"neutral",quantity:""}))};};
const api=async(locationId,action,draft)=>{const response=await fetch(API,{method:"POST",headers:{"Content-Type":"application/json","x-umma-staff":window.ummaStaffAuth.credential()},body:JSON.stringify({locationId,action,draft}),cache:"no-store",signal:AbortSignal.timeout(20000)});const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||"Сервис недоступен");return result.data;};
function mount(root,{locationId,catalog=[]}){
 const key="umma:recipe-measurement:"+window.ummaStaffAuth.actorId()+":"+locationId;
 let draft=fresh("other"),busy=false,received=[],catalogReady=false,pickerIndex=null;
 const eligible=()=>received.filter(c=>draft.kind!=="prep"||(c.source==="stock"&&["kg","g"].includes(c.base_unit)));
 const itemFor=row=>received.find(c=>c.id===row.sourceId&&c.source===row.source);
 function bindRow(row,item){
  row.name=item.name;row.source=item.source;row.sourceId=item.id;
  const options=compatible(item.base_unit,item.name);
  if(!options.includes(row.unit))row.unit=item.base_unit;
  if(draft.kind==="prep")row.state="raw";
  else if(item.source==="measurement")row.state=/очищенн|нетто/i.test(item.name)?"clean":"prepared";
  else if(/неочищенн|брутто/i.test(item.name))row.state="raw";
  else if(/очищенн|нетто/i.test(item.name))row.state="clean";
  else if(row.state==="clean"||row.state==="prepared")row.state="neutral";
 }
 function autoBind(){
  for(const row of draft.inputs){
   if(itemFor(row)||!row.name)continue;
   const key=normalized(row.name), aliases={"мука":"мука","вода":"вода","яйца":"яйцо куриное","перец черный":"перец молотый","лук репчатый":"лук репчатый","морковь":"морковь","картофель":"картофель"};
   const needle=aliases[key]||key;
   const candidates=eligible().filter(c=>(row.state!=="clean"&&row.state!=="prepared"||c.source==="measurement")&&normalized(c.name)===needle);
   const prefix=candidates.length?candidates:eligible().filter(c=>(row.state!=="clean"&&row.state!=="prepared"||c.source==="measurement")&&normalized(c.name).startsWith(needle+" "));
   if(prefix.length===1)bindRow(row,prefix[0]);
  }
 }
 async function loadCatalog(repaint=true){
  try{received=await api(locationId,"catalog");catalogReady=true;autoBind();persist();if(repaint&&!busy)draw();}
  catch(e){catalogReady=false;status.textContent="Не удалось загрузить склад: "+e.message; if(repaint&&!busy)draw();}
 }
 try{const saved=JSON.parse(localStorage.getItem(key)||"null");if(saved?.id&&Array.isArray(saved.inputs)&&kinds[saved.kind])draft=saved;}catch{}
 if(!draft.prepLosses||!Array.isArray(draft.prepLosses.trimmings))draft.prepLosses=freshLosses();
 const persist=()=>{try{localStorage.setItem(key,JSON.stringify(draft));}catch{}};
 const wrap=el("section",null,{className:"owner-card recipe-measurement"});
 wrap.append(el("h2","Замеры повара"));
 const template=select({"":"Выберите шаблон",...Object.fromEntries(Object.entries(templates).map(([k,v])=>[k,v[1]||"Своя карта"]))},"");
 const form=el("form",null,{className:"owner-grid"}),status=el("p",null,{className:"owner-message"}),history=el("div",null,{className:"owner-grid"});status.setAttribute("role","status");
 const set=(next)=>{draft=next;if(!draft.prepLosses)draft.prepLosses=freshLosses();pickerIndex=null;autoBind();persist();draw();};
 template.onchange=()=>{if(!template.value||busy)return;if(draft.inputs.some(i=>Number(i.quantity)>0)&&!confirm("Заменить незавершённый замер новым шаблоном?")){template.value="";return;}set(fresh(template.value));template.value="";};
 wrap.append(field("Выберите заготовку или блюдо",template),form,status,el("p","Замеры не списывают продукты со склада.",{className:"recipe-note"}),el("h3","Сохранённые замеры"),btn("Обновить список",()=>{void loadCatalog();void load();}),history);root.append(wrap);
 function update(obj,prop,node){node.addEventListener("input",()=>{obj[prop]=node.value;persist();summary();});node.addEventListener("change",()=>{obj[prop]=node.value;persist();summary();});return node;}
 let calc,wasteDisplay,spoilageReasonField;
 const roundG=v=>Math.round(v*1000)/1000;
 const toG=v=>roundG(Number(v||0)*1000);
 function prepBalance(){
  const a=draft.inputs[0],loss=draft.prepLosses;
  const gross=grams(a?.quantity,a?.unit),net=grams(draft.outputQuantity,draft.outputUnit);
  const spoiled=toG(loss.spoilageKg),trimming=roundG(loss.trimmings.reduce((sum,t)=>sum+toG(t.kg),0));
  const remaining=roundG(gross-net-spoiled-trimming);
  const waste=loss.wasteMethod==="calculated"?remaining:toG(loss.wasteKg);
  const difference=roundG(gross-net-spoiled-trimming-waste);
  const ready=Number.isFinite(gross)&&gross>0&&draft.outputQuantity!==""&&Number.isFinite(net)&&net>=0;
  const valid=ready&&(loss.wasteMethod!=="weighed"||loss.wasteKg!=="")&&net<=gross&&Number.isFinite(remaining)&&remaining>=0&&waste>=0&&spoiled>=0&&loss.trimmings.every(t=>Number(t.kg)>0&&t.name.trim())&&!(spoiled>0&&!loss.spoilageReason.trim())&&Math.abs(difference)<=(loss.wasteMethod==="calculated"?0.001:1);
  return {gross,net,spoiled,trimming,remaining,waste,difference,ready,valid};
 }
 function summary(){
  if(!calc)return;
  if(draft.kind==="prep"){
   const b=prepBalance();
   if(wasteDisplay)wasteDisplay.textContent=b.ready&&b.remaining>=0?fmt((draft.prepLosses.wasteMethod==="calculated"?b.remaining:b.waste)/1000)+" кг":"— кг";
   if(spoilageReasonField)spoilageReasonField.hidden=!(b.spoiled>0);
   if(!b.ready){calc.textContent="Укажите исходный и чистый вес (0, если весь объём забракован).";calc.dataset.error="false";}
   else if(b.remaining<0){calc.textContent="Чистый вес, обрезки и порча превышают исходный вес.";calc.dataset.error="true";}
   else if(Math.abs(b.difference)>(draft.prepLosses.wasteMethod==="calculated"?0.001:1)){calc.textContent="Баланс не сходится: "+fmt(b.difference)+" г. Проверьте веса.";calc.dataset.error="true";}
   else{calc.textContent="Выход "+fmt(b.net/b.gross*100)+"% · отходы "+fmt(b.waste/b.gross*100)+"%"+(b.difference?" · расхождение "+fmt(b.difference)+" г (допуск 1 г)":" · баланс сходится");calc.dataset.error="false";}
  }else if(draft.kind==="forming"&&Number(draft.outputQuantity)>0&&draft.outputUnit==="pcs"){
   calc.textContent="Расход на 1 шт.: "+draft.inputs.filter(i=>Number(i.quantity)>0).map(i=>i.name+" — "+fmt(Number(i.quantity)/Number(draft.outputQuantity))+" "+(units[i.unit]||i.unit)).join(" · ");
  }else calc.textContent="";
 }
 function draw(){
  form.replaceChildren();wasteDisplay=null;spoilageReasonField=null;
  const kind=select(kinds,draft.kind);kind.onchange=()=>{draft.kind=kind.value;if(draft.kind==="prep"){draft.inputs=[{name:draft.inputs[0]?.name||"",unit:"kg",state:"raw",quantity:""}];draft.outputUnit="kg";draft.prepLosses=freshLosses();}persist();draw();};
  form.append(field("Этап",kind),field("Название результата",update(draft,"name",input(draft.name,{required:true,maxLength:160,placeholder:"Например, начинка для мантов"}))));
  form.append(el("h3",draft.kind==="prep"?"Сырьё до очистки":"Ингредиенты"));
  for(const [i,row] of draft.inputs.entries()){
   const item=itemFor(row),card=el("div",null,{className:"recipe-ingredient-row"});
   const identity=el("div",null,{className:"recipe-ingredient-identity"});
   identity.append(photo(row.name,item?.image_url));
   const copy=el("div",null,{className:"recipe-ingredient-copy"});
   copy.append(el("strong",row.name||"Выберите ингредиент"));
   if(item)copy.append(el("small",item.source==="measurement"?"Заготовка · замер":"Из приходов"));
   else copy.append(el("small",catalogReady?"Выберите из склада":"Загрузка склада…",{className:"recipe-missing"}));
   identity.append(copy,btn(item?"Заменить":"Выбрать",()=>{pickerIndex=i;draw();}));card.append(identity);
   if(item){
    const line=el("div",null,{className:"recipe-qty-line"});
    const qty=update(row,"quantity",number(row.quantity));qty.placeholder="0";qty.setAttribute("aria-label","Количество "+row.name);
    const opts=Object.fromEntries(compatible(item.base_unit,item.name).map(u=>[u,units[u]]));
    const unit=update(row,"unit",select(opts,row.unit));unit.setAttribute("aria-label","Единица "+row.name);
    line.append(qty,unit);card.append(line);
    if(draft.kind!=="prep"&&item.source==="stock"&&/лук|морков|картоф|св[её]кл|капуст|огур|помидор|чеснок|перец болгар|укроп|тыкв/i.test(row.name)){
      const possible={neutral:states.neutral,raw:states.raw};
      if(/очищенн|нетто/i.test(item.name)&&!/неочищенн/i.test(item.name))possible.clean=states.clean;
      card.append(field("Состояние",update(row,"state",select(possible,row.state))));
    }
   }
   if(draft.kind!=="prep"&&draft.inputs.length>1)card.append(btn("Убрать",()=>{draft.inputs.splice(i,1);pickerIndex=null;persist();draw();}));
   form.append(card);
  }
  if(draft.kind!=="prep"&&draft.inputs.length<50){const add=btn("+ Добавить ингредиент",()=>{pickerIndex=-1;draw();});add.className="recipe-add";form.append(add);}
  if(pickerIndex!==null){
   const panel=el("section",null,{className:"recipe-picker"});
   const heading=el("div",null,{className:"recipe-picker-heading"});heading.append(el("strong","Выберите из приходов и заготовок"),btn("Закрыть",()=>{pickerIndex=null;draw();}));panel.append(heading);
   const query=input("",{type:"search",placeholder:"Поиск: соль, перец, мясо"});query.setAttribute("aria-label","Поиск ингредиента");panel.append(query);
   const list=el("div",null,{className:"recipe-picker-list"});panel.append(list);
   function search(){
    list.replaceChildren();
    const key=normalized(query.value);
    const items=eligible().filter(it=>normalized(it.name).includes(key)).slice(0,100);
    if(!catalogReady)list.append(el("p","Склад ещё не загружен."),btn("Обновить склад",()=>loadCatalog()));
    else if(!items.length)list.append(el("p","Нет в проведённых приходах. Сначала оформите поступление.",{className:"recipe-missing"}),btn("Обновить склад",()=>loadCatalog()));
    for(const item of items){
      const b=btn("",()=>{const row=pickerIndex===-1?{name:"",unit:item.base_unit,state:"neutral",quantity:""}:draft.inputs[pickerIndex];if(!row)return;bindRow(row,item);if(pickerIndex===-1)draft.inputs.push(row);pickerIndex=null;persist();draw();});
      b.className="recipe-picker-item";b.append(photo(item.name,item.image_url),el("span",item.name),el("small",item.source==="measurement"?"Заготовка":units[item.base_unit]||item.base_unit));list.append(b);
    }
   }
   query.addEventListener("input",search);search();form.append(panel);
  }
  form.append(el("h3",draft.kind==="prep"?"Вес после очистки (нетто)":"Фактический выход всей партии"));
  const out=el("div",null,{className:"owner-actions recipe-output"});
  const outputNumber=number(draft.outputQuantity);if(draft.kind==="prep")outputNumber.min="0";
  out.append(field("Количество",update(draft,"outputQuantity",outputNumber)),field("Единица",update(draft,"outputUnit",select(draft.kind==="prep"?{kg:"кг",g:"г"}:units,draft.outputUnit))));form.append(out);
  if(draft.kind==="prep"){
   const loss=draft.prepLosses;
   const panel=el("section",null,{className:"recipe-losses"});
   panel.append(el("h3","Отходы и обрезки"));
   const wasteCard=el("div",null,{className:"recipe-loss-card"});
   const wasteHeader=el("div",null,{className:"recipe-loss-heading"});wasteHeader.append(el("strong","Технологические отходы"),el("small","Шелуха, кожура и непригодные обрезки"));wasteCard.append(wasteHeader);
   const method=select({calculated:"Рассчитать по разнице",weighed:"Взвесить отдельно"},loss.wasteMethod);
   method.onchange=()=>{loss.wasteMethod=method.value;persist();draw();};
   wasteCard.append(field("Способ учёта",method));
   if(loss.wasteMethod==="weighed"){
     const w=number(loss.wasteKg);w.min="0";w.placeholder="0";wasteCard.append(field("Вес отходов, кг",update(loss,"wasteKg",w)));
   }else{wasteDisplay=el("strong","— кг",{className:"recipe-loss-value"});wasteCard.append(wasteDisplay);}
   panel.append(wasteCard);
   const trimCard=el("div",null,{className:"recipe-loss-card"});
   const trimHead=el("div",null,{className:"recipe-loss-heading"});trimHead.append(el("strong","Пригодные обрезки"),el("small","Сохранить отдельно для другой заготовки"));trimCard.append(trimHead);
   for(const [i,t] of loss.trimmings.entries()){
     const row=el("div",null,{className:"recipe-trim-row"});
     row.append(field("Название",update(t,"name",input(t.name,{maxLength:160,placeholder:"Например, кости для бульона"}))),field("Вес, кг",update(t,"kg",number(t.kg))),btn("Убрать",()=>{loss.trimmings.splice(i,1);persist();draw();}));trimCard.append(row);
   }
   if(loss.trimmings.length<20)trimCard.append(btn("+ Добавить пригодную обрезку",()=>{loss.trimmings.push({name:"",kg:""});persist();draw();}));
   panel.append(trimCard);
   const spoilCard=el("div",null,{className:"recipe-loss-card"});spoilCard.append(el("strong","Порча / брак"));
   const spoil=number(loss.spoilageKg);spoil.min="0";spoil.placeholder="0";spoilCard.append(field("Вес испорченного сырья, кг",update(loss,"spoilageKg",spoil)));
   spoilageReasonField=field("Причина порчи",update(loss,"spoilageReason",input(loss.spoilageReason,{maxLength:500,placeholder:"Например, гниль или повреждение"})));spoilageReasonField.hidden=!(Number(loss.spoilageKg)>0);spoilCard.append(spoilageReasonField);panel.append(spoilCard);form.append(panel);
  }
  if(draft.kind!=="prep"&&["forming","cooking","portion"].includes(draft.kind))form.append(field("Общий вес результата, г (необязательно)",update(draft,"outputWeightG",number(draft.outputWeightG))));
  calc=el("p",null,{className:"owner-message"});form.append(calc);
  const notes=el("textarea",null,{value:draft.notes,maxLength:1500,placeholder:"Особенности рецепта, время приготовления, потери"});const extra=el("details",null,{open:!!draft.notes});extra.append(el("summary","Комментарий"),field("Комментарий",update(draft,"notes",notes)));form.append(extra);
  const save=el("button","Сохранить замер",{type:"submit",className:"owner-primary",disabled:busy});form.append(save);summary();
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const payload={...draft,outputQuantity:Number(draft.outputQuantity),outputWeightG:draft.outputWeightG?Number(draft.outputWeightG):null,inputs:draft.inputs.map(i=>({...i,quantity:Number(i.quantity)}))};
  if(!catalogReady||!draft.name.trim()||!(payload.outputQuantity>0||(draft.kind==="prep"&&draft.outputQuantity!==""&&payload.outputQuantity===0))||!payload.inputs.length||payload.inputs.some(i=>!i.sourceId||!i.source||!i.name.trim()||!(i.quantity>0))){status.textContent="Выберите ингредиенты из склада, введите их количество и фактический выход. Неиспользованные строки уберите.";return;}
  if(draft.kind==="prep"){
   const b=prepBalance(),loss=draft.prepLosses;
   if(!b.valid){status.textContent="Проверьте баланс массы, названия и вес обрезков, причину порчи. Для взвешенных отходов допустимо расхождение до 1 г.";return;}
   payload.prepBreakdown={wasteMethod:loss.wasteMethod,wasteG:b.waste,spoilageG:b.spoiled,spoilageReason:loss.spoilageReason,trimmings:loss.trimmings.map(t=>({name:t.name.trim(),quantityG:toG(t.kg)}))};
  }
  busy=true; Array.from(form.elements).forEach(n=>n.disabled=true);template.disabled=true;status.textContent="Сохраняем…";
  try{const saved=await api(locationId,"save",payload);set(fresh("other"));status.textContent="Замер сохранён: "+saved.name+". Остатки не изменены.";await load();await loadCatalog(false);}
  catch(e){status.textContent=e.message+" Черновик сохранён на этом устройстве. Повторите попытку.";}
  finally{busy=false;template.disabled=false;draw();}
 };
 async function load(){
  history.replaceChildren(el("p","Загрузка…"));
  try{const rows=await api(locationId,"list");
   history.replaceChildren();
   if(!rows.length){history.append(el("p","Замеров пока нет."));return;}
   for(const r of rows){
    const card=el("details",null,{className:"owner-batch"});
    card.append(el("summary",r.name+" · "+fmt(r.output_quantity)+" "+units[r.output_unit]),el("p",date(r.created_at)+" · черновик для проверки"));
    const list=el("ul");
    for(const i of r.inputs)list.append(el("li",i.name+" — "+fmt(i.quantity)+" "+units[i.unit]+" · "+states[i.state]));
    card.append(list);
    if(r.output_weight_g!=null)card.append(el("p","Общий вес: "+fmt(r.output_weight_g)+" г"));
    if(r.kind==="prep"){const a=r.inputs[0],g=grams(a.quantity,a.unit),n=grams(r.output_quantity,r.output_unit),b=r.prep_breakdown;
     if(b){
      const trimTotal=b.trimmings.reduce((sum,t)=>sum+Number(t.quantityG),0),delta=roundG(g-n-Number(b.wasteG)-Number(b.spoilageG)-trimTotal);
      card.append(el("p","Чистый выход: "+fmt(n/1000)+" кг ("+fmt(n/g*100)+"%)"),el("p","Технологические отходы: "+fmt(b.wasteG/1000)+" кг · "+(b.wasteMethod==="calculated"?"по разнице":"взвешены")));
      for(const t of b.trimmings)card.append(el("p","Пригодные обрезки: "+t.name+" — "+fmt(t.quantityG/1000)+" кг"));
      card.append(el("p","Порча: "+fmt(b.spoilageG/1000)+" кг"+(b.spoilageReason?" · "+b.spoilageReason:"")));
      if(delta)card.append(el("p","Расхождение: "+fmt(delta)+" г"));
     }else card.append(el("p","Разница веса: "+fmt((g-n)/1000)+" кг · категории отходов не зафиксированы"));
    }
    if(r.notes)card.append(el("p",r.notes));
    card.append(btn("Повторить замер по составу",()=>{if(busy)return;if(draft.inputs.some(i=>Number(i.quantity)>0)&&!confirm("Заменить незавершённый замер?"))return;set({id:crypto.randomUUID(),kind:r.kind,name:r.name,outputQuantity:"",outputUnit:r.output_unit,outputWeightG:"",notes:"",prepLosses:{...freshLosses(),trimmings:(r.prep_breakdown?.trimmings||[]).map(t=>({name:t.name,kg:""}))},inputs:r.inputs.map(i=>({...i,quantity:""}))});form.scrollIntoView({block:"start"});}));
    history.append(card);
   }
  }catch(e){history.replaceChildren(el("p",e.message));}
 }
 draw();void load();void loadCatalog();
}
// Combined cashier/kitchen employees can measure production without leaving the POS.
const counterOpen=document.getElementById("counterRecipeOpen");
const counterDialog=document.getElementById("counterRecipeDialog");
const counterLocation=document.getElementById("posLocation");
let counterRecipeLocations=[];
function counterRecipeVenue(){return counterRecipeLocations.find(l=>l.id===counterLocation?.value);}
function syncCounterRecipeAccess(){if(counterOpen)counterOpen.hidden=!counterRecipeVenue();}
document.addEventListener("umma:ingredient-stock-configure",event=>{
 const link=document.getElementById("recipeMeasurementShortcut");
 counterRecipeLocations=event.detail?.locations||[];
 if(link)link.hidden=!counterRecipeLocations.length;
 syncCounterRecipeAccess();
});
counterLocation?.addEventListener("change",syncCounterRecipeAccess);
counterOpen?.addEventListener("click",()=>{
 const venue=counterRecipeVenue();
 if(!venue||!counterDialog||counterDialog.open)return;
 const content=document.getElementById("counterRecipeContent");
 document.getElementById("counterRecipeLocation").textContent=venue.name;
 content.replaceChildren();
 mount(content,{locationId:venue.id});
 counterDialog.showModal();
 counterDialog.scrollTop=0;
});
document.getElementById("counterRecipeClose")?.addEventListener("click",()=>counterDialog?.close());
document.addEventListener("umma:staff-tab",event=>{if(event.detail!=="pos"&&counterDialog?.open)counterDialog.close();if(event.detail==="pos")syncCounterRecipeAccess();});
window.ummaRecipeMeasurements={mount};
})();
