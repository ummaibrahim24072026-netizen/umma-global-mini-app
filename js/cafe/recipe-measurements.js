/* Staff measurement workbook. Records observations only; never posts inventory. */
(()=>{
"use strict";
const API="https://zwzojugspldexyyljwpr.supabase.co/functions/v1/cafe-recipe-measurements";
const kinds={prep:"Очистка / обработка",dough:"Тесто",filling:"Начинка",forming:"Формовка",cooking:"Приготовление",portion:"Комплектация",other:"Другая заготовка"};
const units={kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порц."};
const states={neutral:"Без уточнения",raw:"Неочищенное / брутто",clean:"Очищенное / нетто",prepared:"Готовая заготовка"};
const hasPrepState=item=>item?.source==="stock"&&/лук|морков|картоф|св[её]кл|капуст|огур|помидор|чеснок|перец болгар|укроп|тыкв/i.test(item.name);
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
 "cooking-manti-beef":["cooking","Манты с говядиной","portion",[["Манты с говядиной — сырые","pcs","prepared"]]],
 "forming-samsa":["forming","Самса — сырая","pcs",[["Тесто для самсы","g","prepared"],["Начинка для самсы","g","prepared"]]],
 "pilaf":["cooking","Плов с ягнятиной","portion",[["Ягнятина","g"],["Рис","g"],["Морковь","g"],["Лук репчатый","g"],["Масло растительное","g"],["Жир","g"],["Нут","g"],["Зира","g"],["Соль","g"],["Вода","ml"]]],
 "damlama-meat":["cooking","Дамлама с мясом","portion",[["Ягнятина","g"],["Картофель","g"],["Морковь","g"],["Лук репчатый","g"],["Капуста","g"],["Помидоры","g"],["Перец болгарский","g"],["Масло растительное","g"],["Соль","g"],["Специи","g"]]],
 "damlama-veg":["cooking","Дамлама овощная","portion",[["Картофель","g"],["Морковь","g"],["Лук репчатый","g"],["Капуста","g"],["Помидоры","g"],["Перец болгарский","g"],["Масло растительное","g"],["Соль","g"],["Специи","g"]]],
 "hot-other":["cooking","Другое горячее блюдо","portion",[]],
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
const isMass=u=>["g","kg"].includes(u),isVolume=u=>["ml","l"].includes(u);
const smallUnit=u=>u==="kg"?"g":u==="l"?"ml":u;
const compatible=(base,name)=>isMass(base)?["g","kg"]:isVolume(base)?["ml","g","l","kg"]:base==="pcs"&&/вода.*19\s*л/i.test(name)?["ml","l","pcs"]:[base];
const parseQuantity=v=>/^\d+(?:[.,]\d+)?$/.test(String(v).trim())?Number(String(v).replace(",",".")):NaN;
const validDensity=v=>Number.isFinite(v)&&v>=0.1&&v<=5;
const roundQuantity=v=>Math.round(v*1e9)/1e9;
function convertQuantity(n,from,to,density,base,name){
 if(from===to)return n;
 if(base==="pcs"&&/вода.*19\s*л/i.test(name)){const scale={pcs:19000,l:1000,ml:1};return roundQuantity(n*scale[from]/scale[to]);}
 if(!(isMass(from)||isVolume(from))||!(isMass(to)||isVolume(to)))return NaN;
 let q=n*(["kg","l"].includes(from)?1000:1);
 if(isMass(from)!==isMass(to)){if(!validDensity(density))return NaN;q=isMass(from)?q/density:q*density;}
 return roundQuantity(q/(["kg","l"].includes(to)?1000:1));
}
function switchUnit(obj,qtyKey,unitKey,to,density,base,name){
 if(obj[qtyKey]!==""&&obj[qtyKey]!=null){
  const converted=convertQuantity(parseQuantity(obj[qtyKey]),obj[unitKey],to,density,base,name);
  if(!Number.isFinite(converted))return false;
  obj[qtyKey]=String(converted);
 }
 obj[unitKey]=to;return true;
}
const densityFor=item=>item?.density_g_ml??"";
function preparationSteps(name,kind){
 const n=String(name||"").toLowerCase();
 if(/плов/.test(n))return ["Взвесить ингредиенты по рассчитанной норме; подготовить рис, мясо и овощи.","Разогреть казан и жир/масло по рецептуре. Обжарить мясо, лук и морковь в принятой на кухне последовательности.","Приготовить зирвак: добавить специи, воду и нут, если он входит в состав.","Выложить подготовленный рис; довести до готовности по утверждённому режиму.","Проверить выход, разложить по порциям согласно карте комплектации; записать фактический расход."];
 if(/дамлама/.test(n))return ["Взвесить и подготовить все ингредиенты согласно норме; нарезать овощи.","Подготовить казан; добавить масло и мясо, если оно входит в рецептуру.","Уложить овощи и специи слоями согласно рецептуре кухни.","Накрыть и тушить по утверждённому режиму до готовности.","Проверить выход, порционировать и записать фактический расход."];
 if(kind==="filling"||/начинка/.test(n))return ["Взвесить мясо, очищенный лук, жир и специи по рассчитанной норме.","Измельчить мясо, лук и жир согласно технологии кухни.","Соединить ингредиенты, равномерно перемешать; проверить выход начинки.","Маркировать партию и передать на следующий этап."];
 if(kind==="dough"||/тесто/.test(n))return ["Взвесить ингредиенты по норме.","Замесить тесто в последовательности, установленной поваром.","Выдержать тесто по рецептуре, взвесить выход."];
 if(kind==="forming"||/лепка|сырые манты|манты.*сырые/.test(n))return ["Подготовить и взвесить тесто и начинку.","Разделить заготовки по рассчитанной норме на изделие.","Сформовать изделия, пересчитать и взвесить партию."];
 if(/манты/.test(n)&&kind!=="forming")return ["Подготовить сырые манты по норме и приготовить на пару по режиму кухни.","Проверить готовность, пересчитать и скомплектовать порции по утверждённой норме.","Записать фактический выпуск и расход."];
 if(kind==="prep")return ["Взвесить исходное сырьё.","Очистить и обработать.","Взвесить чистый выход и отходы."];
 if(kind==="portion"||/порция/.test(n))return ["Подготовить компоненты блюда по норме.","Взвесить компоненты каждой порции и скомплектовать.","Пересчитать готовые порции."];
 return ["Подготовить ингредиенты по рассчитанной норме.","Готовить в последовательности и режиме, зафиксированных в техкарте кухни.","Проверить готовность; взвесить или пересчитать фактический выпуск."];
}
function scaleRecipeRows(rows,target,base){
 if(!(Number.isFinite(target)&&target>0&&Number.isFinite(base)&&base>0)||!rows.length)return null;
 const scaled=rows.map(row=>({...row,quantity:roundQuantity(Number(row.quantity)*target/base)}));
 return scaled.every(row=>Number.isFinite(row.quantity)&&row.quantity>0)?scaled:null;
}
function planInBase(value,unit,base,portionG){
 const n=parseQuantity(value);
 if(!(n>0))return NaN;
 if(unit===base)return n;
 if(unit==="portion"&&isMass(base)&&parseQuantity(portionG)>0)return convertQuantity(n*parseQuantity(portionG),"g",base,NaN);
 return convertQuantity(n,unit,base,NaN);
}
function stepsList(name,kind){
 const list=el("ol");for(const step of preparationSteps(name,kind))list.append(el("li",step));return list;
}
function inputMassTotal(rows){
 if(!rows.length)return NaN;
 let total=0;
 for(const row of rows){
  const n=parseQuantity(row.quantity),density=parseQuantity(row.densityGml);
  if(!(n>0)||!Number.isFinite(n))return NaN;
  const g=isMass(row.unit)?convertQuantity(n,row.unit,"g",NaN):isVolume(row.unit)&&validDensity(density)?convertQuantity(n,row.unit,"g",density):NaN;
  if(!Number.isFinite(g))return NaN;
  total+=g;
 }
 return roundQuantity(total);
}
const autoOutput=d=>d.kind!=="prep"&&isMass(d.outputUnit)&&!d.outputManual;
const effectiveOutput=d=>autoOutput(d)?convertQuantity(inputMassTotal(d.inputs),"g",d.outputUnit,NaN):parseQuantity(d.outputQuantity);
const normalized=s=>String(s||"").toLowerCase().replaceAll("ё","е").replace(/[^а-яa-z0-9]+/gi," ").trim();
const el=(tag,text,props={})=>{const n=Object.assign(document.createElement(tag),props);if(text!=null)n.textContent=text;return n;};
const btn=(text,fn,primary=false)=>el("button",text,{type:"button",onclick:fn,className:primary?"owner-primary":""});
const field=(title,node)=>{let l=el("label",title);l.append(node);return l;};
const select=(opts,value)=>{const s=el("select");for(const [v,t] of Object.entries(opts))s.append(el("option",t,{value:v}));s.value=value;return s;};
const input=(value,props={})=>el("input",null,{value:value??"",...props});
const number=(value)=>input(value,{type:"text",inputMode:"decimal",pattern:"[0-9]+([.,][0-9]+)?",placeholder:"0"});
const fmt=v=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3}).format(Number(v));
const fmtStock=v=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:9}).format(Number(v));
const date=v=>new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"}).format(new Date(v));
const grams=(n,u)=>u==="kg"?parseQuantity(n)*1000:u==="g"?parseQuantity(n):NaN;
const freshLosses=()=>({wasteMethod:"calculated",wasteKg:"",spoilageKg:"",spoilageReason:"",trimmings:[]});
const fresh=key=>{const [kind,name,outputUnit,rows]=templates[key]||templates.other;return {unitVersion:2,id:crypto.randomUUID(),templateKey:key,kind,name,outputUnit:smallUnit(outputUnit),outputManual:kind==="cooking",outputQuantity:"",outputWeightG:"",notes:"",prepLosses:freshLosses(),inputs:rows.map(([name,unit,state])=>({name,unit:smallUnit(unit),state:state||"neutral",quantity:""}))};};
const api=async(locationId,action,draft)=>{const response=await fetch(API,{method:"POST",headers:{"Content-Type":"application/json","x-umma-staff":window.ummaStaffAuth.credential()},body:JSON.stringify({locationId,action,draft}),cache:"no-store",signal:AbortSignal.timeout(20000)});const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||"Сервис недоступен");return result.data;};
function mount(root,{locationId,catalog=[],onApprove=null,canApprove=null} ){
 const key="umma:recipe-measurement:"+window.ummaStaffAuth.actorId()+":"+locationId;
 let draft=fresh("other"),busy=false,received=[],catalogReady=false,pickerIndex=null,active=false,lossDetailsOpen=false;
 const eligible=()=>received.filter(c=>draft.kind!=="prep"||(c.source==="stock"&&["kg","g"].includes(c.base_unit)));
 const itemFor=row=>received.find(c=>c.id===row.sourceId&&c.source===row.source);
 function bindRow(row,item){
  const same=row.sourceId===item.id&&row.source===item.source;
  row.name=item.name;row.source=item.source;row.sourceId=item.id;
  const options=compatible(item.base_unit,item.name);
  if(!same||!options.includes(row.unit)){row.unit=smallUnit(item.base_unit);row.densityGml=densityFor(item);}
  if(isVolume(item.base_unit)&&row.densityGml==null)row.densityGml=densityFor(item);
  if(!isVolume(item.base_unit))row.densityGml="";
  if(draft.kind==="prep")row.state="raw";
  else if(item.source==="measurement"||catalog.some(s=>s.id===item.id&&s.item_type==="semi_finished"))row.state=/очищенн|нетто/i.test(item.name)?"clean":"prepared";
  else if(/неочищенн|брутто/i.test(item.name))row.state="raw";
  else if(/очищенн|нетто/i.test(item.name))row.state="clean";
  else if(row.state==="clean"||row.state==="prepared")row.state="neutral";
 }
 function autoBind(){
  for(const row of draft.inputs){
   const current=itemFor(row);if(current){if(isVolume(current.base_unit)&&row.densityGml==null)row.densityGml=densityFor(current);continue;}if(!row.name)continue;
   const key=normalized(row.name), aliases={"мука":"мука","вода":"вода","яйца":"яйцо куриное","перец черный":"перец молотый","лук репчатый":"лук репчатый","морковь":"морковь","картофель":"картофель"};
   const needle=aliases[key]||key;
   const candidates=eligible().filter(c=>normalized(c.name)===needle);
   const stockMatches=candidates.filter(c=>c.source==="stock");
   if(stockMatches.length===1&&(row.state!=="clean"&&row.state!=="prepared"||catalog.some(s=>s.id===stockMatches[0].id&&s.item_type==="semi_finished"))){bindRow(row,stockMatches[0]);continue;}
   const safeCandidates=candidates.filter(c=>row.state!=="clean"&&row.state!=="prepared"||c.source==="measurement");
   const prefix=safeCandidates.length?safeCandidates:eligible().filter(c=>(row.state!=="clean"&&row.state!=="prepared"||c.source==="measurement")&&normalized(c.name).startsWith(needle+" "));
   if(prefix.length===1)bindRow(row,prefix[0]);
  }
 }
 async function loadCatalog(repaint=true){
  try{received=await api(locationId,"catalog");catalogReady=true;autoBind();persist();if(repaint&&!busy)draw();}
  catch(e){catalogReady=false;status.textContent="Не удалось загрузить склад: "+e.message; if(repaint&&!busy)draw();}
 }
 try{const saved=JSON.parse(localStorage.getItem(key)||"null");if(saved?.id&&Array.isArray(saved.inputs)&&kinds[saved.kind])draft=saved;}catch{}
 if(draft.unitVersion!==2){for(const row of draft.inputs){switchUnit(row,"quantity","unit",smallUnit(row.unit),NaN,row.unit,row.name);}switchUnit(draft,"outputQuantity","outputUnit",smallUnit(draft.outputUnit),NaN,draft.outputUnit,draft.name);draft.unitVersion=2;}
 if(draft.outputManual==null){draft.outputManual=draft.kind!=="prep"&&parseQuantity(draft.outputQuantity)>0;if(draft.kind!=="prep"&&!draft.outputManual)draft.outputQuantity="";}
 if(!draft.prepLosses||!Array.isArray(draft.prepLosses.trimmings))draft.prepLosses=freshLosses();
 active=Boolean(draft.name||draft.inputs.length||draft.templateKey==="other"&&draft.customStarted);
 const persist=()=>{try{localStorage.setItem(key,JSON.stringify(draft));}catch{}};
 const wrap=el("section",null,{className:"owner-card recipe-measurement"});
 const chooser=el("div",null,{className:"recipe-chooser"});
 const form=el("form",null,{className:"owner-grid"}),status=el("p",null,{className:"owner-message"}),history=el("div",null,{className:"owner-grid"});status.setAttribute("role","status");
 const historyPanel=el("details",null,{className:"recipe-history"});historyPanel.append(el("summary","Сохранённые замеры"),history);
 const hasProgress=()=>Boolean(draft.outputQuantity!==""&&draft.outputQuantity!=null||draft.notes||draft.inputs.some(i=>i.quantity!=="")||draft.prepLosses.trimmings.length||draft.prepLosses.spoilageKg||draft.prepLosses.wasteKg);
 const set=(next,show=true)=>{draft=next;active=show;lossDetailsOpen=false;if(!draft.prepLosses)draft.prepLosses=freshLosses();pickerIndex=null;autoBind();persist();draw();};
 const toChooser=()=>{if(busy)return;if(hasProgress()&&!confirm("Начать другую карту? Несохранённые данные текущего замера будут заменены."))return;status.textContent="";set(fresh("other"),false);};
 const openTemplate=k=>{if(busy||hasProgress()&&!confirm("Начать другую карту? Текущий незавершённый замер будет заменён."))return;status.textContent="";const next=fresh(k);if(k==="other")next.customStarted=true;set(next);form.scrollIntoView({block:"start"});};
 const planPanel=el("section",null,{className:"owner-grid"});planPanel.append(el("h3","Готовить по сохранённому замеру"),el("p","Загрузка…"));chooser.append(planPanel,el("h3","Создать технологический замер"));
 const mantiFlow=el("section",null,{className:"owner-card"});
 mantiFlow.append(el("h3","Манты с говядиной — этапы производства"),el("small","Сохраняйте замеры по очереди. После утверждения и выпуска используйте готовые полуфабрикаты на следующем этапе."));
 const mantiActions=el("div",null,{className:"owner-actions"});
 for(const [k,label] of [["manti-beef","Начинка"],["manti-dough","Тесто"],["forming-manti","Лепка"],["cooking-manti-beef","Готовые порции"]]){
  mantiActions.append(btn(label,()=>openTemplate(k)));
 }
 mantiFlow.append(mantiActions,el("small","Норма лепки для текущего замера: 20 г теста + 80 г начинки на 1 мант. Утвердите фактический результат отдельно."));chooser.append(mantiFlow);
 const groups={prep:"Очистка сырья",dough:"Тесто",filling:"Начинки",forming:"Лепка",cooking:"Горячие блюда / приготовление",portion:"Порции"};
 const categoryGrid=el("div",null,{className:"recipe-category-grid"});chooser.append(categoryGrid);
 for(const [kind,label] of Object.entries(groups)){
  const group=el("details",null,{className:"recipe-category",open:kind==="cooking"});
  const summary=el("summary",null);const art=el("span",null,{className:"recipe-category-photo recipe-category-photo-"+kind});art.setAttribute("aria-hidden","true");
  const chevron=el("span",null,{className:"recipe-category-chevron"});chevron.setAttribute("aria-hidden","true");
  summary.append(art,el("span",label,{className:"recipe-category-label"}),chevron);group.append(summary);
  const tiles=el("div",null,{className:"recipe-template-list"});
  for(const [k,v] of Object.entries(templates).filter(([,v])=>v[0]===kind)){
   const b=btn(v[1],()=>openTemplate(k));b.className="recipe-template-tile";tiles.append(b);
  }
  group.append(tiles);categoryGrid.append(group);
 }
 const custom=btn("+ Другая технологическая карта",()=>openTemplate("other"));custom.className="recipe-add";chooser.append(custom);
 wrap.append(chooser,form,status,historyPanel);root.append(wrap);
 function update(obj,prop,node){node.addEventListener("input",()=>{obj[prop]=node.value;persist();summary();});node.addEventListener("change",()=>{obj[prop]=node.value;persist();summary();});return node;}
 let calc,wasteDisplay,spoilageReasonField,autoOutputField,autoOutputHint;
 const roundG=v=>Math.round(v*1000)/1000;
 const toG=v=>v===""||v==null?0:roundG(parseQuantity(v)*1000);
 function lossInput(obj,key){const n=number(obj[key]===""||obj[key]==null?"":Number.isFinite(toG(obj[key]))?String(toG(obj[key])):String(obj[key]));n.addEventListener("input",()=>{const v=parseQuantity(n.value);obj[key]=n.value===""?"":Number.isFinite(v)?String(v/1000):n.value;persist();summary();});return n;}
 function prepBalance(){
  const a=draft.inputs[0],loss=draft.prepLosses;
  const gross=grams(a?.quantity,a?.unit),net=grams(draft.outputQuantity,draft.outputUnit);
  const spoiled=toG(loss.spoilageKg),trimming=roundG(loss.trimmings.reduce((sum,t)=>sum+toG(t.kg),0));
  const remaining=roundG(gross-net-spoiled-trimming);
  const waste=loss.wasteMethod==="calculated"?remaining:toG(loss.wasteKg);
  const difference=roundG(gross-net-spoiled-trimming-waste);
  const ready=Number.isFinite(gross)&&gross>0&&draft.outputQuantity!==""&&Number.isFinite(net)&&net>=0;
  const valid=ready&&(loss.wasteMethod!=="weighed"||loss.wasteKg!=="")&&net<=gross&&Number.isFinite(remaining)&&remaining>=0&&waste>=0&&spoiled>=0&&loss.trimmings.every(t=>parseQuantity(t.kg)>0&&t.name.trim())&&!(spoiled>0&&!loss.spoilageReason.trim())&&Math.abs(difference)<=(loss.wasteMethod==="calculated"?0.001:1);
  return {gross,net,spoiled,trimming,remaining,waste,difference,ready,valid};
 }
 function summary(){
  if(autoOutputField){
    const total=effectiveOutput(draft);
    autoOutputField.value=Number.isFinite(total)&&total>0?String(total):"";
    autoOutputHint.textContent=Number.isFinite(total)&&total>0?"Рассчитано по ингредиентам. Если вес изменился после приготовления, укажите его вручную.":"Заполните количества. Для мл/л нужна плотность; для штук укажите вес партии вручную.";
   }
   if(!calc)return;
  if(draft.kind==="prep"){
   const b=prepBalance();
   if(wasteDisplay)wasteDisplay.textContent=b.ready&&b.remaining>=0?fmt(draft.prepLosses.wasteMethod==="calculated"?b.remaining:b.waste)+" г":"— г";
   if(spoilageReasonField)spoilageReasonField.hidden=!(b.spoiled>0);
   if(!b.ready){calc.textContent="Укажите исходный и чистый вес (0, если весь объём забракован).";calc.dataset.error="false";}
   else if(b.remaining<0){calc.textContent="Чистый вес, обрезки и порча превышают исходный вес.";calc.dataset.error="true";}
   else if(Math.abs(b.difference)>(draft.prepLosses.wasteMethod==="calculated"?0.001:1)){calc.textContent="Баланс не сходится: "+fmt(b.difference)+" г. Проверьте веса.";calc.dataset.error="true";}
   else{calc.textContent="Выход "+fmt(b.net/b.gross*100)+"% · отходы "+fmt(b.waste/b.gross*100)+"%"+(b.difference?" · расхождение "+fmt(b.difference)+" г (допуск 1 г)":" · баланс сходится");calc.dataset.error="false";}
  }else if(draft.kind==="forming"&&parseQuantity(draft.outputQuantity)>0&&draft.outputUnit==="pcs"){
   const rows=draft.inputs.filter(i=>parseQuantity(i.quantity)>0),count=parseQuantity(draft.outputQuantity);const total=rows.length&&rows.every(i=>["kg","g"].includes(i.unit))?rows.reduce((sum,i)=>sum+grams(i.quantity,i.unit),0):null;
   calc.textContent="На 1 шт.: "+rows.map(i=>i.name+" — "+fmt(parseQuantity(i.quantity)/count)+" "+(units[i.unit]||i.unit)).join(" · ")+(total!==null?"\nВес по ингредиентам: "+fmt(total/count)+" г/шт.":"")+(parseQuantity(draft.outputWeightG)>0?"\nФактический вес: "+fmt(parseQuantity(draft.outputWeightG)/count)+" г/шт.":"");
  }else calc.textContent="";
 }
 function draw(){
  form.replaceChildren();wasteDisplay=null;spoilageReasonField=null;calc=null;autoOutputField=null;autoOutputHint=null;
  chooser.hidden=active;form.hidden=!active;historyPanel.hidden=active;
  if(!active)return;
  const kind=select(kinds,draft.kind);kind.onchange=()=>{draft.kind=kind.value;draft.outputQuantity="";draft.outputManual=draft.kind==="cooking";if(draft.kind==="prep"){draft.inputs=[{name:draft.inputs[0]?.name||"",unit:"g",state:"raw",quantity:""}];draft.outputUnit="g";draft.prepLosses=freshLosses();}persist();draw();};
  const heading=el("div",null,{className:"recipe-form-heading"}),headingTitle=el("h3",draft.name||"Новая технологическая карта");heading.append(headingTitle,btn("Сменить",toChooser));form.append(heading);
  const details=el("details",null,{className:"recipe-edit-details",open:!draft.name});const nameInput=update(draft,"name",input(draft.name,{maxLength:160,placeholder:"Например, начинка для мантов"}));nameInput.addEventListener("input",()=>{headingTitle.textContent=draft.name||"Новая технологическая карта";});details.append(el("summary","Название и этап"),field("Этап",kind),field("Название результата",nameInput));form.append(details);
  form.append(el("h3",draft.kind==="prep"?"Вес до очистки (брутто)":"Ингредиенты"));
  for(const [i,row] of draft.inputs.entries()){
   const item=itemFor(row),card=el("div",null,{className:"recipe-ingredient-row"});
   const identity=btn("",()=>{pickerIndex=i;draw();});identity.className="recipe-ingredient-identity";identity.setAttribute("aria-label",(item?"Заменить ":"Выбрать ")+(row.name||"ингредиент"));
   identity.append(photo(row.name,item?.image_url));
   const copy=el("div",null,{className:"recipe-ingredient-copy"});
   copy.append(el("strong",row.name||"Выберите ингредиент"));
   if(item)copy.append(el("small",item.source==="measurement"?"Заготовка · замер":"Из приходов"));
   else copy.append(el("small",catalogReady?"Выберите из склада":"Загрузка склада…",{className:"recipe-missing"}));
   identity.append(copy,el("span","›",{className:"recipe-chevron"}));card.append(identity);
   if(item){
    const line=el("div",null,{className:"recipe-qty-line"});
    const qty=update(row,"quantity",number(row.quantity));qty.placeholder="0";qty.setAttribute("aria-label","Количество "+row.name);
    const opts=Object.fromEntries(compatible(item.base_unit,item.name).map(u=>[u,units[u]]));
    const unit=select(opts,row.unit);unit.setAttribute("aria-label","Единица "+row.name);
    const equivalent=el("small",null,{className:"recipe-stock-equivalent"});
    const refreshEquivalent=()=>{
      const n=parseQuantity(row.quantity),density=parseQuantity(row.densityGml);
      const converted=convertQuantity(n,row.unit,item.base_unit,density,item.base_unit,item.name);
      equivalent.textContent=Number.isFinite(converted)&&n>0?"В учётной единице: "+fmtStock(converted)+" "+units[item.base_unit]:isVolume(item.base_unit)&&isMass(row.unit)?"Укажите плотность продукта для пересчёта в объём.":"";
    };
    unit.onchange=()=>{
      if(!switchUnit(row,"quantity","unit",unit.value,parseQuantity(row.densityGml),item.base_unit,item.name)){
       unit.value=row.unit;status.textContent="Для смены единицы проверьте количество и плотность. Чтобы ввести новый замер, очистите количество.";return;
      }status.textContent="";persist();draw();
    };
    line.append(qty,unit);card.append(line);
    if(isVolume(item.base_unit)){
      const density=update(row,"densityGml",number(row.densityGml??""));density.placeholder="Например, 0,920";
      const info=el("details",null,{open:isMass(row.unit)});info.append(el("summary","Плотность (г/мл)"),field("Граммов в 1 мл продукта",density),el("small","Для взвешивания жидкости в граммах укажите плотность с упаковки или измерьте её. Для масла 0,920 — только ориентир."));
      density.addEventListener("input",refreshEquivalent);card.append(info);
    }
    qty.addEventListener("input",refreshEquivalent);card.append(equivalent);refreshEquivalent();
    if(draft.kind!=="prep"&&hasPrepState(item)){
      const possible={raw:states.raw,clean:states.clean};
      const stateSelect=select(possible,row.state);
      const placeholder=el("option","Выберите состояние",{value:"",disabled:true});stateSelect.prepend(placeholder);
      stateSelect.value=Object.hasOwn(possible,row.state)?row.state:"";stateSelect.required=true;
      const stateField=field("Состояние",update(row,"state",stateSelect));stateField.className="recipe-state-field";card.append(stateField);
    }
   }
   if(draft.kind!=="prep"){const remove=btn("×",()=>{draft.inputs.splice(i,1);pickerIndex=null;persist();draw();});remove.className="recipe-remove";remove.setAttribute("aria-label","Убрать "+(row.name||"ингредиент"));card.append(remove);}
   form.append(card);
  }
  if(draft.kind!=="prep"&&draft.inputs.length<50){const add=btn("+ Добавить ингредиент",()=>{pickerIndex=-1;draw();});add.className="recipe-add";form.append(add);}
  if(pickerIndex!==null){
   const panel=el("section",null,{className:"recipe-picker"});
   const heading=el("div",null,{className:"recipe-picker-heading"});heading.append(el("strong","Выберите ингредиент"),btn("Назад",()=>{pickerIndex=null;draw();}));panel.append(heading);
   const query=input("",{type:"search",placeholder:"Поиск: соль, перец, мясо"});query.setAttribute("aria-label","Поиск ингредиента");panel.append(query);
   const list=el("div",null,{className:"recipe-picker-list"});panel.append(list);
   function search(){
    list.replaceChildren();
    const key=normalized(query.value);
    const items=eligible().filter(it=>normalized(it.name).includes(key)).slice(0,100);
    if(!catalogReady)list.append(el("p","Склад ещё не загружен."),btn("Обновить склад",()=>loadCatalog()));
    else if(!items.length)list.append(el("p","Нет в проведённых приходах. Сначала оформите поступление.",{className:"recipe-missing"}),btn("Обновить склад",()=>loadCatalog()));
    for(const item of items){
      const b=btn("",()=>{const row=pickerIndex===-1?{name:"",unit:item.base_unit,state:"neutral",quantity:""}:draft.inputs[pickerIndex];if(!row)return;if((row.sourceId&&row.sourceId!==item.id)||(row.source&&row.source!==item.source))row.quantity="";bindRow(row,item);if(pickerIndex===-1)draft.inputs.push(row);const index=draft.inputs.indexOf(row);pickerIndex=null;persist();draw();const q=form.querySelectorAll(".recipe-ingredient-row")[index]?.querySelector("input");q?.scrollIntoView({block:"nearest"});q?.focus({preventScroll:true});});
      b.className="recipe-picker-item";b.append(photo(item.name,item.image_url),el("span",item.name),el("small",item.source==="measurement"?"Заготовка":units[item.base_unit]||item.base_unit));list.append(b);
    }
   }
   query.addEventListener("input",search);search();form.replaceChildren(panel);panel.scrollIntoView({block:"start"});return;
  }
  form.append(el("h3",draft.kind==="prep"?"Вес после очистки (нетто)":autoOutput(draft)?"Расчётный выход всей партии":"Фактический выход всей партии"));
  const out=el("div",null,{className:"owner-actions recipe-output"});
  const outputNumber=number(draft.outputQuantity);if(draft.kind==="prep")outputNumber.min="0";
   if(autoOutput(draft)){outputNumber.readOnly=true;autoOutputField=outputNumber;}
  const outputUnit=select(draft.kind==="prep"?{g:"г",kg:"кг"}:units,draft.outputUnit);
  outputUnit.onchange=()=>{
   if(autoOutput(draft)){draft.outputQuantity="";draft.outputUnit=outputUnit.value;draft.outputManual=false;persist();draw();return;}
    if(!switchUnit(draft,"outputQuantity","outputUnit",outputUnit.value,NaN,draft.outputUnit,"")){
    outputUnit.value=draft.outputUnit;status.textContent="Очистите количество, чтобы выбрать другую размерность выхода.";return;
   }status.textContent="";persist();draw();
  };
  out.append(field(draft.kind==="prep"?"Чистый вес":"Количество",autoOutput(draft)?outputNumber:update(draft,"outputQuantity",outputNumber)),field("Единица",outputUnit));form.append(out);
   if(draft.kind!=="prep"&&isMass(draft.outputUnit)){
    if(autoOutput(draft)){
     autoOutputHint=el("small",null,{className:"recipe-stock-equivalent"});form.append(autoOutputHint);
     form.append(btn("Указать фактический вес",()=>{const n=effectiveOutput(draft);draft.outputManual=true;draft.outputQuantity=Number.isFinite(n)?String(n):"";persist();draw();form.querySelector(".recipe-output input")?.focus();}));
    }else form.append(btn("Рассчитать по ингредиентам",()=>{draft.outputManual=false;draft.outputQuantity="";persist();draw();}));
   }
  if(draft.kind==="prep"){
   const loss=draft.prepLosses;
   const panel=el("section",null,{className:"recipe-losses"});
   panel.append(el("h3","Отходы"));
   const wasteCard=el("div",null,{className:"recipe-loss-card"});
   const wasteHeader=el("div",null,{className:"recipe-loss-heading"});wasteHeader.append(el("strong","Шелуха, кожура и отходы"),el("small",loss.wasteMethod==="weighed"?"Взвешены отдельно":"Рассчитываются автоматически по разнице веса"));wasteCard.append(wasteHeader);
   const method=select({calculated:"Рассчитать по разнице",weighed:"Взвесить отдельно"},loss.wasteMethod);
   method.onchange=()=>{loss.wasteMethod=method.value;persist();draw();};
   const advanced=el("details",null,{className:"recipe-loss-advanced",open:lossDetailsOpen||loss.wasteMethod==="weighed"||!!loss.trimmings.length||parseQuantity(loss.spoilageKg)>0});advanced.append(el("summary","Отдельно взвесить отходы, указать обрезки или порчу"),field("Способ учёта отходов",method));advanced.ontoggle=()=>{lossDetailsOpen=advanced.open;};
   if(loss.wasteMethod==="weighed"){
     const w=lossInput(loss,"wasteKg");advanced.append(field("Вес отходов, г",w));
   }wasteDisplay=el("strong","— г",{className:"recipe-loss-value"});wasteCard.append(wasteDisplay);
   panel.append(wasteCard);
   const trimCard=el("div",null,{className:"recipe-loss-card"});
   const trimHead=el("div",null,{className:"recipe-loss-heading"});trimHead.append(el("strong","Пригодные обрезки"),el("small","Сохранить отдельно для другой заготовки"));trimCard.append(trimHead);
   for(const [i,t] of loss.trimmings.entries()){
     const row=el("div",null,{className:"recipe-trim-row"});
     row.append(field("Название",update(t,"name",input(t.name,{maxLength:160,placeholder:"Например, кости для бульона"}))),field("Вес, г",lossInput(t,"kg")),btn("Убрать",()=>{loss.trimmings.splice(i,1);persist();draw();}));trimCard.append(row);
   }
   if(loss.trimmings.length<20)trimCard.append(btn("+ Добавить пригодную обрезку",()=>{loss.trimmings.push({name:"",kg:""});persist();draw();}));
   advanced.append(trimCard);
   const spoilCard=el("div",null,{className:"recipe-loss-card"});spoilCard.append(el("strong","Порча / брак"));
   const spoil=lossInput(loss,"spoilageKg");spoilCard.append(field("Вес испорченного сырья, г",spoil));
   spoilageReasonField=field("Причина порчи",update(loss,"spoilageReason",input(loss.spoilageReason,{maxLength:500,placeholder:"Например, гниль или повреждение"})));spoilageReasonField.hidden=!(parseQuantity(loss.spoilageKg)>0);spoilCard.append(spoilageReasonField);advanced.append(spoilCard);panel.append(advanced);form.append(panel);
  }
  if(draft.kind!=="prep"&&["forming","cooking","portion"].includes(draft.kind))form.append(field("Общий вес готовой партии, г (необязательно)",update(draft,"outputWeightG",number(draft.outputWeightG))));
  calc=el("p",null,{className:"owner-message"});form.append(calc);
  const notes=el("textarea",null,{value:draft.notes,maxLength:1500,"ariaLabel":"Технология и комментарии",placeholder:"Уточните последовательность, время, режим, нарезку и особенности вашей рецептуры"});const extra=el("details",null,{className:"recipe-edit-details",open:!!draft.notes||draft.kind==="cooking"});extra.append(el("summary","Технология приготовления и комментарии"),el("small","Шаблон последовательности — уточните его с поваром; нормы не заполнены автоматически."),stepsList(draft.name,draft.kind),field("Инструкция вашей кухни",update(draft,"notes",notes)));form.append(extra);
  const save=el("button","Сохранить замер",{type:"submit",className:"owner-primary",disabled:busy});form.append(save);summary();
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const payload={...draft,outputQuantity:effectiveOutput(draft),outputWeightG:draft.outputWeightG?parseQuantity(draft.outputWeightG):null,inputs:draft.inputs.map(i=>({...i,quantity:parseQuantity(i.quantity),densityGml:i.densityGml?parseQuantity(i.densityGml):null}))};
  if(!draft.name.trim()){status.textContent="Введите название технологической карты.";form.querySelector(".recipe-edit-details").open=true;form.querySelector(".recipe-edit-details input").focus();return;}
  if(!catalogReady||!(payload.outputQuantity>0||(draft.kind==="prep"&&draft.outputQuantity!==""&&payload.outputQuantity===0))||!payload.inputs.length||payload.inputs.some(i=>!i.sourceId||!i.source||!i.name.trim()||!(i.quantity>0))){status.textContent=autoOutput(draft)&&!Number.isFinite(payload.outputQuantity)?"Заполните количество каждого ингредиента. Если вес не рассчитывается (штуки или жидкость без плотности), укажите фактический вес вручную.":"Выберите ингредиенты из склада, введите их количество и выход. Неиспользованные строки уберите.";status.scrollIntoView({block:"nearest"});return;}
  if(payload.inputs.some(i=>{const item=itemFor(i);return !item||!compatible(item.base_unit,item.name).includes(i.unit)||!Number.isFinite(convertQuantity(i.quantity,i.unit,item.base_unit,i.densityGml,item.base_unit,item.name))||i.densityGml!=null&&!validDensity(i.densityGml);})||draft.outputWeightG&&!Number.isFinite(payload.outputWeightG)){status.textContent="Проверьте количество и плотность жидких ингредиентов (г/мл).";return;}
  if(draft.kind==="prep"){
   const b=prepBalance(),loss=draft.prepLosses;
   if(!b.valid){status.textContent="Проверьте баланс массы, названия и вес обрезков, причину порчи. Для взвешенных отходов допустимо расхождение до 1 г.";status.scrollIntoView({block:"nearest"});return;}
   payload.prepBreakdown={wasteMethod:loss.wasteMethod,wasteG:b.waste,spoilageG:b.spoiled,spoilageReason:loss.spoilageReason,trimmings:loss.trimmings.map(t=>({name:t.name.trim(),quantityG:toG(t.kg)}))};
  }
  busy=true; Array.from(form.elements).forEach(n=>n.disabled=true);status.textContent="Сохраняем…";
  try{const saved=await api(locationId,"save",payload);set(fresh("other"),false);status.textContent="Замер сохранён: "+saved.name+". Остатки не изменены.";status.scrollIntoView({block:"nearest"});await load();await loadCatalog(false);}
  catch(e){status.textContent=e.message+" Черновик сохранён на этом устройстве. Повторите попытку.";}
  finally{busy=false;draw();}
 };
 function revise(r){
      if(busy||hasProgress()&&!confirm("Заменить незавершённый замер?"))return false;
      const b=r.prep_breakdown;
      const prepLosses=b?{...freshLosses(),wasteMethod:b.wasteMethod,wasteKg:String(b.wasteG/1000),spoilageKg:String(b.spoilageG/1000),spoilageReason:b.spoilageReason,trimmings:b.trimmings.map(t=>({name:t.name,kg:String(t.quantityG/1000)}))}:freshLosses();
      set({unitVersion:2,id:crypto.randomUUID(),kind:r.kind,name:r.name,outputUnit:r.output_unit,outputQuantity:String(r.output_quantity),outputManual:true,outputWeightG:r.output_weight_g==null?"":String(r.output_weight_g),notes:r.notes||"",prepLosses,inputs:r.inputs.map(i=>({...i,quantity:String(i.quantity),densityGml:i.densityGml??undefined}))});
      status.textContent="Состав скопирован в новый замер. Исправьте только нужные строки; прежний замер не изменится.";
      form.scrollIntoView({block:"start"});
      return true;
 }
 function measurePrep(i){
  if(busy||hasProgress()&&!confirm("Заменить незавершённый замер?"))return false;
  const next=fresh(/лук/i.test(i.name)?"onion":"vegetable");
  const item=received.find(c=>c.source==="stock"&&c.id===i.sourceId);
  if(!item){status.textContent="Не удалось найти исходное сырьё в приходах.";return false;}
  if(!/лук/i.test(i.name))next.name=item.name+" — очищенный";
  next.inputs[0]={name:item.name,source:item.source,sourceId:item.id,quantity:"",unit:smallUnit(item.base_unit),state:"raw"};
  set(next);
  status.textContent="Укажите фактический вес сырья до очистки и весь выход после очистки. Не вводите предполагаемый вес.";
  form.scrollIntoView({block:"start"});return true;
 }
 const approvalActions={revise,measurePrep};
 function renderPlans(rows){
  planPanel.replaceChildren(el("h3","Готовить по сохранённому замеру"),el("small","Предварительный расчёт по фактическому замеру; для складского выпуска требуется утверждённая техкарта."));
  const usable=rows.filter(r=>Number(r.output_quantity)>0&&r.inputs?.length);
  if(!usable.length){planPanel.append(el("p","Сначала сохраните замер блюда или заготовки."));return;}
  const choose=el("select");choose.setAttribute("aria-label","Выберите блюдо");
  choose.append(el("option","Выберите блюдо или заготовку",{value:""}));
  for(const r of usable)choose.append(el("option",r.name+" · "+fmt(r.output_quantity)+" "+units[r.output_unit]+" · "+date(r.created_at),{value:r.id}));
  const body=el("div",null,{className:"owner-grid"});planPanel.append(field("Блюдо",choose),body);
  choose.onchange=()=>{
   body.replaceChildren();const r=usable.find(x=>x.id===choose.value);if(!r)return;
   const base=r.output_unit,qty=number(isMass(base)?String(convertQuantity(Number(r.output_quantity),base,"kg",NaN)):String(r.output_quantity));
   const opts=isMass(base)?{kg:"кг",g:"г",portion:"порции"}:{[base]:units[base]};
   const unit=select(opts,isMass(base)?"kg":base),portion=number(""),portionField=field("Вес одной порции, г",portion);
   const result=el("div",null,{className:"owner-grid"});
   body.append(field("Сколько приготовить",qty),field("Единица",unit),portionField,result);
   function render(){
    portionField.hidden=unit.value!=="portion"||!isMass(base);
    result.replaceChildren();const target=planInBase(qty.value,unit.value,base,portion.value);
    const scaled=scaleRecipeRows(r.inputs,target,Number(r.output_quantity));
    if(!scaled){result.append(el("p","Укажите объём приготовления"+(portionField.hidden?".":" и вес порции.")));return;}
    result.append(el("h3","Ингредиенты к подготовке"));
    const list=el("ul");for(const i of scaled)list.append(el("li",i.name+" — "+fmtStock(i.quantity)+" "+units[i.unit]+(i.unit==="pcs"&&!Number.isInteger(i.quantity)?" (взвесьте или уточните дробное количество)":"")));result.append(list,el("h3","Последовательность приготовления"),stepsList(r.name,r.kind));
    if(r.notes)result.append(el("strong","Инструкция / комментарии кухни"),el("p",r.notes));
    result.append(btn("Начать новый замер по расчёту",()=>{
     if(busy||hasProgress()&&!confirm("Заменить текущий незавершённый замер?"))return;
     const planned=scaled.map(i=>({...i,quantity:String(i.quantity),densityGml:i.densityGml??undefined}));
     set({unitVersion:2,id:crypto.randomUUID(),kind:r.kind,name:r.name,outputUnit:base,outputQuantity:"",outputManual:!isMass(base)||r.kind==="prep"||r.kind==="cooking",outputWeightG:"",notes:r.notes||"",prepLosses:freshLosses(),inputs:planned});
     status.textContent="Нормы подставлены. После приготовления укажите фактический расход и выход.";form.scrollIntoView({block:"start"});
    },true));
    if(onApprove)result.append(btn(canApprove?.(r,rows)?"Утвердить состав как техкарту":"Проверить связь со складом",()=>onApprove(r,rows,approvalActions)));
   }
   qty.oninput=portion.oninput=render;unit.onchange=render;render();
  };
 }
 async function load(){
  history.replaceChildren(el("p","Загрузка…"));
  try{const rows=await api(locationId,"list");
   history.replaceChildren();renderPlans(rows);
   if(!rows.length){history.append(el("p","Замеров пока нет."));return;}
   for(const r of rows){
    const card=el("details",null,{className:"owner-batch"});
    card.append(el("summary",r.name+" · "+fmt(r.output_quantity)+" "+units[r.output_unit]),el("p",date(r.created_at)+" · черновик для проверки"));
    const list=el("ul");
    for(const i of r.inputs)list.append(el("li",i.name+" — "+fmt(i.quantity)+" "+units[i.unit]+" · "+states[i.state]+(i.baseUnit&&i.baseUnit!==i.unit?" · учёт: "+fmtStock(i.baseQuantity)+" "+(units[i.baseUnit]||i.baseUnit):"")));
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
    if(onApprove)card.append(btn(canApprove?.(r,rows)?"Утвердить техкарту":"Проверить связь со складом",()=>onApprove(r,rows,approvalActions),true));
    card.append(btn("Уточнить состав и склад",()=>revise(r)));
    card.append(btn("Повторить замер по составу",()=>{if(busy)return;if(hasProgress()&&!confirm("Заменить незавершённый замер?"))return;set({unitVersion:2,id:crypto.randomUUID(),kind:r.kind,name:r.name,outputQuantity:"",outputManual:r.kind==="cooking",outputUnit:smallUnit(r.output_unit),outputWeightG:"",notes:r.notes||"",prepLosses:{...freshLosses(),trimmings:(r.prep_breakdown?.trimmings||[]).map(t=>({name:t.name,kg:""}))},inputs:r.inputs.map(i=>({...i,unit:smallUnit(i.unit),quantity:"",densityGml:i.densityGml??undefined}))});form.scrollIntoView({block:"start"});}));
    history.append(card);
   }
  }catch(e){history.replaceChildren(el("p",e.message));planPanel.replaceChildren(el("h3","Готовить по сохранённому замеру"),el("p",e.message));}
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
window.ummaRecipeMeasurements={mount,preparationSteps,scaleRecipeRows,planInBase,loadMeasurements:locationId=>api(locationId,"list")};
})();

