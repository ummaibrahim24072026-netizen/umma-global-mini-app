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
 "other":["other","","kg",[["","kg"]]]
};
const el=(tag,text,props={})=>{const n=Object.assign(document.createElement(tag),props);if(text!=null)n.textContent=text;return n;};
const btn=(text,fn,primary=false)=>el("button",text,{type:"button",onclick:fn,className:primary?"owner-primary":""});
const field=(title,node)=>{let l=el("label",title);l.append(node);return l;};
const select=(opts,value)=>{const s=el("select");for(const [v,t] of Object.entries(opts))s.append(el("option",t,{value:v}));s.value=value;return s;};
const input=(value,props={})=>el("input",null,{value:value??"",...props});
const number=(value)=>input(value,{type:"number",min:"0.000001",step:"any",inputMode:"decimal"});
const fmt=v=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:3}).format(Number(v));
const date=v=>new Intl.DateTimeFormat("ru-RU",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"short",timeStyle:"short"}).format(new Date(v));
const grams=(n,u)=>u==="kg"?Number(n)*1000:u==="g"?Number(n):NaN;
const fresh=key=>{const [kind,name,outputUnit,rows]=templates[key]||templates.other;return {id:crypto.randomUUID(),kind,name,outputUnit,outputQuantity:"",outputWeightG:"",notes:"",inputs:rows.map(([name,unit,state])=>({name,unit,state:state||"neutral",quantity:""}))};};
const api=async(locationId,action,draft)=>{const response=await fetch(API,{method:"POST",headers:{"Content-Type":"application/json","x-umma-staff":window.ummaStaffAuth.credential()},body:JSON.stringify({locationId,action,draft}),cache:"no-store",signal:AbortSignal.timeout(20000)});const result=await response.json();if(!response.ok||!result.ok)throw Error(result.error||"Сервис недоступен");return result.data;};
function mount(root,{locationId,catalog=[]}){
 const key="umma:recipe-measurement:"+window.ummaStaffAuth.actorId()+":"+locationId;
 let draft=fresh("other"),busy=false;
 try{const saved=JSON.parse(localStorage.getItem(key)||"null");if(saved?.id&&Array.isArray(saved.inputs)&&saved.inputs.length&&kinds[saved.kind])draft=saved;}catch{}
 const persist=()=>{try{localStorage.setItem(key,JSON.stringify(draft));}catch{}};
 const wrap=el("section",null,{className:"owner-card recipe-measurement"});
 wrap.append(el("h2","Замеры повара"),el("p","Взвесьте сырьё и фактический выход. Черновик не списывает продукты и не изменяет действующие техкарты."));
 const template=select({"":"Выберите шаблон",...Object.fromEntries(Object.entries(templates).map(([k,v])=>[k,v[1]||"Своя карта"]))},"");
 const form=el("form",null,{className:"owner-grid"}),status=el("p",null,{className:"owner-message"}),history=el("div",null,{className:"owner-grid"});status.setAttribute("role","status");
 const datalist=el("datalist",null,{id:"recipe-measurement-catalog-"+crypto.randomUUID()});
 const names=new Set(catalog.filter(i=>i.is_active!==false&&!/тест|^B2B/i.test(i.name_ru||"")).map(i=>i.name_ru).filter(Boolean));
 for(const v of names)datalist.append(el("option",null,{value:v}));wrap.append(datalist);
 const set=(next)=>{draft=next;persist();draw();};
 template.onchange=()=>{if(!template.value||busy)return;if(draft.inputs.some(i=>Number(i.quantity)>0)&&!confirm("Заменить незавершённый замер новым шаблоном?")){template.value="";return;}set(fresh(template.value));template.value="";};
 wrap.append(field("Что измеряем",template),form,status,el("h3","Сохранённые замеры"),btn("Обновить список",()=>load()),history);root.append(wrap);
 function update(obj,prop,node){node.addEventListener("input",()=>{obj[prop]=node.value;persist();summary();});node.addEventListener("change",()=>{obj[prop]=node.value;persist();summary();});return node;}
 let calc;
 function summary(){
  if(!calc)return;
  if(draft.kind==="prep"){
   const a=draft.inputs[0],gross=grams(a?.quantity,a?.unit),net=grams(draft.outputQuantity,draft.outputUnit);
   calc.textContent=gross>0&&net>0?(net<=gross?"Отходы: "+fmt((gross-net)/1000)+" кг · выход "+fmt(net/gross*100)+"%":"Вес после очистки больше исходного. Проверьте замер."):"Укажите вес до и после очистки.";
  }else if(draft.kind==="forming"&&Number(draft.outputQuantity)>0&&draft.outputUnit==="pcs"){
   calc.textContent="Расход на 1 шт.: "+draft.inputs.filter(i=>Number(i.quantity)>0).map(i=>i.name+" — "+fmt(Number(i.quantity)/Number(draft.outputQuantity))+" "+(units[i.unit]||i.unit)).join(" · ");
  }else calc.textContent="";
 }
 function draw(){
  form.replaceChildren();
  const kind=select(kinds,draft.kind);kind.onchange=()=>{draft.kind=kind.value;if(draft.kind==="prep"){draft.inputs=[{name:draft.inputs[0]?.name||"",unit:"kg",state:"raw",quantity:""}];draft.outputUnit="kg";}persist();draw();};
  form.append(field("Этап",kind),field("Название результата",update(draft,"name",input(draft.name,{required:true,maxLength:160,placeholder:"Например, начинка для мантов"}))));
  form.append(el("h3",draft.kind==="prep"?"Сырьё до очистки":"Фактически использовали"));
  for(const [i,row] of draft.inputs.entries()){
   const card=el("div",null,{className:"owner-card"});const name=update(row,"name",input(row.name,{required:true,maxLength:160,placeholder:"Название ингредиента"}));name.setAttribute("list",datalist.id);
   const unit=update(row,"unit",select(draft.kind==="prep"?{kg:"кг",g:"г"}:units,row.unit));
   card.append(field("Ингредиент",name));
   if(draft.kind!=="prep")card.append(field("Состояние",update(row,"state",select(states,row.state))));
   const line=el("div",null,{className:"owner-actions"});line.append(field("Количество",update(row,"quantity",number(row.quantity))),field("Единица",unit));card.append(line);
   if(draft.kind!=="prep"&&draft.inputs.length>1)card.append(btn("Убрать ингредиент",()=>{draft.inputs.splice(i,1);persist();draw();}));
   form.append(card);
  }
  if(draft.kind!=="prep"&&draft.inputs.length<50)form.append(btn("+ Добавить ингредиент",()=>{draft.inputs.push({name:"",unit:"g",state:"neutral",quantity:""});persist();draw();}));
  form.append(el("h3",draft.kind==="prep"?"Вес после очистки (нетто)":"Фактический выход всей партии"));
  const out=el("div",null,{className:"owner-actions"});
  out.append(field("Количество",update(draft,"outputQuantity",number(draft.outputQuantity))),field("Единица",update(draft,"outputUnit",select(draft.kind==="prep"?{kg:"кг",g:"г"}:units,draft.outputUnit))));form.append(out);
  if(draft.kind!=="prep")form.append(field("Дополнительно: общий вес результата, г (если измерили)",update(draft,"outputWeightG",number(draft.outputWeightG))));
  calc=el("p",null,{className:"owner-message"});form.append(calc);
  const notes=el("textarea",null,{value:draft.notes,maxLength:1500,placeholder:"Особенности рецепта, время приготовления, потери"});form.append(field("Комментарий",update(draft,"notes",notes)));
  const save=el("button","Сохранить замер",{type:"submit",className:"owner-primary",disabled:busy});form.append(save);summary();
 }
 form.onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const payload={...draft,outputQuantity:Number(draft.outputQuantity),outputWeightG:draft.outputWeightG?Number(draft.outputWeightG):null,inputs:draft.inputs.map(i=>({...i,quantity:Number(i.quantity)}))};
  if(!draft.name.trim()||!(payload.outputQuantity>0)||payload.inputs.some(i=>!i.name.trim()||!(i.quantity>0))){status.textContent="Заполните выход и количество каждого ингредиента. Неиспользованные строки уберите.";return;}
  busy=true; Array.from(form.elements).forEach(n=>n.disabled=true);template.disabled=true;status.textContent="Сохраняем…";
  try{const saved=await api(locationId,"save",payload);set(fresh("other"));status.textContent="Замер сохранён: "+saved.name+". Остатки не изменены.";await load();}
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
    if(r.kind==="prep"){const a=r.inputs[0],g=grams(a.quantity,a.unit),n=grams(r.output_quantity,r.output_unit);card.append(el("p","Отходы: "+fmt((g-n)/1000)+" кг · выход "+fmt(n/g*100)+"%"));}
    if(r.notes)card.append(el("p",r.notes));
    card.append(btn("Повторить замер по составу",()=>{if(busy)return;if(draft.inputs.some(i=>Number(i.quantity)>0)&&!confirm("Заменить незавершённый замер?"))return;set({id:crypto.randomUUID(),kind:r.kind,name:r.name,outputQuantity:"",outputUnit:r.output_unit,outputWeightG:"",notes:"",inputs:r.inputs.map(i=>({...i,quantity:""}))});form.scrollIntoView({block:"start"});}));
    history.append(card);
   }
  }catch(e){history.replaceChildren(el("p",e.message));}
 }
 draw();void load();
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
