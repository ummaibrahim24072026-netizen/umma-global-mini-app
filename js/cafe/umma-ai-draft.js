/* Conservative, offline command-to-draft parser. Never posts or invents data. */
(() => {
  "use strict";
  const normalize = value => String(value || "").toLocaleLowerCase("ru").replaceAll("ё","е").replaceAll("đ","d")
    .normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[.!?]+$/,"").trim().replace(/\s+/g," ");
  const ruNumbers = Object.fromEntries([
    ["ноль",0],["один",1],["одна",1],["одно",1],["два",2],["две",2],["три",3],["четыре",4],["пять",5],["шесть",6],["семь",7],["восемь",8],["девять",9],
    ["десять",10],["одиннадцать",11],["двенадцать",12],["тринадцать",13],["четырнадцать",14],["пятнадцать",15],["шестнадцать",16],["семнадцать",17],["восемнадцать",18],["девятнадцать",19],
    ["двадцать",20],["тридцать",30],["сорок",40],["пятьдесят",50],["шестьдесят",60],["семьдесят",70],["восемьдесят",80],["девяносто",90],
    ["сто",100],["двести",200],["триста",300],["четыреста",400],["пятьсот",500],["шестьсот",600],["семьсот",700],["восемьсот",800],["девятьсот",900]
  ]);
  const unitWords = {
    "кг":"kg","килограмм":"kg","килограмма":"kg","килограммов":"kg","кило":"kg","kg":"kg",
    "г":"g","гр":"g","грамм":"g","грамма":"g","граммов":"g","g":"g",
    "л":"l","литр":"l","литра":"l","литров":"l","l":"l","лит":"l",
    "мл":"ml","миллилитр":"ml","миллилитра":"ml","миллилитров":"ml","ml":"ml",
    "шт":"pcs","штук":"pcs","штука":"pcs","штуки":"pcs","pcs":"pcs","pieces":"pcs","piece":"pcs","cai":"pcs",
    "порция":"portion","порции":"portion","порций":"portion","portion":"portion","portions":"portion","suat":"portion"
  };
  const unitLabel={kg:"кг",g:"г",l:"л",ml:"мл",pcs:"шт.",portion:"порций"};
  const aliases={рис:["риса"],лук:["лука"],картофель:["картофеля"],морковь:["моркови"],манты:["мантов","манта"],самса:["самсы"],мука:["муки"],молоко:["молока"]};
  // Parse numbers without accepting arbitrary combinations such as "пять пять".
  function numberPart(tokens,start){
    if (/^\d+(?:[.,]\d+)?$/.test(tokens[start]||"")) return {value:Number(tokens[start].replace(",",".")),end:start+1};
    let current=0,total=0,last=Infinity,end=start,thousand=false;
    while(end<tokens.length){
      const token=tokens[end];
      if(["тысяча","тысячи","тысяч"].includes(token) && !thousand){
        total=(current || 1)*1000;current=0;last=Infinity;thousand=true;end++;continue;
      }
      // A numeric token followed by thousand is handled in the price parser.
      const n=ruNumbers[token];
      if(n===undefined || n>=last || (last>=10&&last<20) || last<10 || (n===0 && end!==start)) break;
      current+=n;last=n;end++;
    }
    return end>start ? {value:total+current,end}:null;
  }
  function isCompatible(unit,base){
    return unit===base || ["g","kg"].includes(unit)&&["g","kg"].includes(base) || ["l","ml"].includes(unit)&&["l","ml"].includes(base);
  }
  function parse(text,stock,role){
    const t=normalize(text);
    if(!t || t.length>1000 || /[\n;:!?]/.test(t)) return null;
    const m=t.match(/^(приготовил(?:а|и)?|сделал(?:а|и)?|сварил(?:а|и)?|испек(?:ла|ли)?|выпустил(?:а|и)?|prepared|made|da nau|поступил(?:о|а|и)?|привезл(?:и|а)|купил(?:а|и)?|received|bought|da nhap)\s+(.+)$/);
    if(!m) return null;
    const production=/^(приготов|сделал|сварил|испек|выпустил|prepared|made|da nau)/.test(m[1]);
    if(!production && role==="kitchen") return {question:"Приход может проводить только владелец или менеджер. Используйте роль в пределах своих полномочий."};
    if(!["owner","manager","kitchen"].includes(role)) return {question:"Нет доступа к этой операции."};
    let body=m[2].replace(/шт\.(?=\s|$)/g,"шт").replace(/(\d)\s+(?=\d{3}(?:\s|$))/g,"$1");
    let price=null;
    const priceAt=body.search(/\s+(по|at)\s+/);
    if(priceAt>=0){
      if(production) return null;
      const pc=body.slice(priceAt).replace(/^\s+(по|at)\s+/,"").split(" ");
      const n=numberPart(pc,0);if(!n) return {question:"Укажите цену за единицу и валюту VND."};
      let end=n.end;let value=n.value;
      if(["тысяча","тысячи","тысяч"].includes(pc[end])){value*=1000;end++;}
      if(!["vnd","донгов","донга","донг","₫"].includes(pc[end])) return {question:"Укажите цену именно в донгах VND."};
      end++;
      if(!["за","per"].includes(pc[end])) return {question:"Укажите за какую единицу эта цена, например за кг."};
      end++;
      if(end!==pc.length-1 || !unitWords[pc[end]] || !Number.isInteger(value) || value<0) return {question:"Укажите цену в VND за единицу товара."};
      price={value,unit:unitWords[pc[end]]};body=body.slice(0,priceAt);
    }
    const tokens=body.split(" ");const n=numberPart(tokens,0);
    if(!n || !(n.value>0) || n.value>9999999) return {question:"Укажите точное положительное количество."};
    let start=n.end;let unit=unitWords[tokens[start]];
    if(unit) start++;
    const label=tokens.slice(start).join(" ");
    if(!label) return {question:"Назовите позицию по складскому каталогу."};
    const allowed=(stock||[]).filter(item=>production ? ["finished_good","semi_finished"].includes(item.item_type) :
      ["raw_material","packaging","other"].includes(item.item_type) && !item.linked_product_id);
    const matched=allowed.filter(item=>[item.name_ru,item.name_vi,item.name_en].filter(Boolean).some(name=>{
      const k=normalize(name);
      return k===label || (aliases[k]||[]).includes(label);
    }));
    if(matched.length!==1) return {question:matched.length>1 ? "Несколько позиций совпадают. Назовите точное название одной карточки." : "Не найдена точная позиция «"+label+"». Уточните название из каталога или выберите его в ручной форме."};
    const item=matched[0];
    // A bare count such as "двадцать мантов" is safe only for a unique item with base unit pcs.
    if(!unit && production && item.base_unit==="pcs" && Number.isInteger(n.value)) unit="pcs";
    if(!unit || !isCompatible(unit,item.base_unit) || (unit==="pcs" && !Number.isInteger(n.value))) return {question:"Уточните единицу для «"+item.name_ru+"»: "+(unitLabel[item.base_unit]||item.base_unit)+". Штуки и порции не взаимозаменяемы."};
    if(price && price.unit!==unit) return {question:"Цена и количество должны быть указаны за одну и ту же единицу."};
    const line={itemId:item.id,label:item.name_ru,quantity:n.value,unit};
    if(price) line.unitCost=price.value;
    const draft={kind:production?"production":"purchase",source:"text",lines:[line],inputs:[]};
    if(production){
      draft.usageBasis="unknown";
      draft.question="Фактический выпуск без данных об ингредиентах. Проверьте количество; сырьё не будет списано автоматически. Для фактического расхода выберите его в форме.";
    } else if(!price) draft.question="Цена не указана. Введите фактическую цену за единицу перед проведением.";
    return {draft};
  }
  window.ummaAiDraft={parse};
})();
