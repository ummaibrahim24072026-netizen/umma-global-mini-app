import {JSDOM} from "jsdom";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

const staffHtml=readFileSync("staff.html","utf8");
assert.match(staffHtml, /<script src="js\/cafe\/umma-ai-draft\.js\?v=[^"]+" defer><\/script><script src="js\/cafe\/owner-manager\.js\?v=[^"]+" defer>/, "The actual staff entry point must load the local parser before the assistant");
const source=staffHtml.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
const dom=new JSDOM(source,{runScripts:"outside-only",url:"https://qa.invalid/staff.html?work=owner-manager"});
const {window:w}=dom;
const root=w.document.getElementById("webOwnerManager");
w.eval(readFileSync("js/cafe/umma-ai-draft.js","utf8"));
const requests=[];
const data={role:"owner",mode:"A",days:7,stock:[{id:"rice",name_ru:"Рис",name_vi:"Gạo",base_unit:"kg",item_type:"raw_material",quantity:22,kitchen:0,unit_cost:25000},
    {id:"samsa",name_ru:"Самса",base_unit:"pcs",item_type:"finished_good",quantity:90,kitchen:0,unit_cost:2800}],
  receipts:[
    {id:"purchase-1",date:"2026-12-02",supplier:"MM Mega Market",number:"MM-102",total:500000,
      rows:[{itemId:"rice",name:"Рис",quantity:20,unit:"kg",cost:25000,subtotal:500000}]},
    {id:"purchase-2",date:"2026-12-01",supplier:"Vinamilk",total:850000,
      rows:[{name:"Молоко",quantity:24,unit:"l",cost:35417,subtotal:850000}]},
    {id:"purchase-3",date:"2026-12-01",supplier:null,total:83000,rows:[]},
  ],
  history:[],norms:[],recipes:[],reorder:[],
  standards:[{id:"standard",output_id:"samsa",version:1,yield:100,rows:[{itemId:"rice",quantity:10}]}],
  batches:[{id:"batch",date:"2026-12-02",result:{outputId:"samsa",yield:90,plannedYield:100,usageBasis:"actual",
    rows:[{itemId:"rice",quantity:10}],standard:{version:1,yield:100,rows:[{itemId:"rice",quantity:10}]}}}],menuLinks:[],flows:[],sales:{portions:0,grossLineRevenue:0,knownCost:0,unpricedPortions:0},
  valuation:{knownValue:550000,unpriced:0}};
const button=name=>[...root.querySelectorAll("button")].find(el=>el.textContent===name);
const tick=()=>new Promise(resolve=>setTimeout(resolve,30));

try{
  w.ummaStaffAuth={credential:()=>"web:qa",actorId:()=>10};
  w.AbortSignal=AbortSignal;
  let lost=false;
  w.fetch=async(_url,options)=>{
    assert.equal(options.headers["x-umma-staff"],"web:qa");
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="suppliers" || request.action==="supplier_save"){
      return Response.json({ok:true,data:{canEdit:true,configured:false,alerts:[],
        suppliers:[{id:"basmati",name:"Басмати",items:[{item_id:"rice",name_ru:"Рис",base_unit:"kg",balance:22}]}]}});
    }
    if(request.action==="opening_draft_save") return Response.json({ok:true,data:{revision:1,savedAt:"2026-12-02T00:00:00Z"}});
    if(request.action==="opening_trial") return Response.json({ok:true,data:null});
    if(request.action==="opening_trial_start") return Response.json({ok:true,data:{
      revision:1,openedAt:"2026-12-02T00:00:00Z",batchCount:1,unvaluedCount:0,excludedCount:0,
      batches:[{name_ru:"Фарш",source:"kitchen",quantity:1.5,reserved:0,unit:"kg",unitCostVnd:136000,costStatus:"estimated"}],
    }});
    if(request.action==="opening_draft") return Response.json({ok:true,data:{
      asOf:"2026-12-02T00:00:00Z",candidateCount:1,unvaluedCount:1,reviewCount:0,fingerprint:"a".repeat(32),
      rows:[{stock_item_id:"mince",name_ru:"Фарш",name_vi:"Thịt xay",name_en:"Mince",source:"kitchen",quantity:1.5,reserved:0,
        base_unit:"kg",unit_cost_vnd:null,opening_status:"candidate"}],
    }});
    if(request.action==="interpret") return Response.json({ok:true,draft:{kind:"purchase",source:"text",lines:[
      {itemId:"rice",label:"Gạo <img src=x onerror=alert(1)>",quantity:20,unit:"kg",unitCost:25000,uncertain:true},
    ]}});
    if(request.action==="post"){
      if(!lost){lost=true;throw Error("Связь прервалась");}
      return Response.json({ok:true,data:{kind:request.payload.kind,total:request.payload.kind==="purchase"?500000:null}});
    }
    return Response.json({ok:true,data:{...data,days:request.days || data.days,
      receipts:request.historyDate ? data.receipts.filter(r=>r.date===request.historyDate) : data.receipts}});
  };
  root.ummaLocations=[{id:"cafe",name:"HALAL UMMA"}];
  root.hidden=false;
  root.closest("#webIngredients").hidden=false;
  w.eval(readFileSync("js/cafe/owner-manager.js","utf8"));
  await tick();
  assert.match(root.textContent,/550[\s\u00a0]000/);
  assert.equal(requests.filter(r=>r.action==="opening_draft").length,0);
  button("Проверить остатки").click();
  await tick();
  assert.match(root.textContent,/Из них без оценки 1/);
  assert.match(root.textContent,/Фарш/);
  assert.equal(requests.filter(r=>r.action==="post").length,0);
  const openingForm=button("Сохранить черновик сверки").form;
  const estimateStatus=openingForm.querySelector("select");
  estimateStatus.value="estimated";
  estimateStatus.dispatchEvent(new w.Event("change",{bubbles:true}));
  openingForm.querySelector('input[type="number"]').value="136000";
  openingForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
  await tick();
  assert.deepEqual(requests.find(r=>r.action==="opening_draft_save").estimates,[
    {itemId:"mince",source:"kitchen",status:"estimated",cost:"136000",note:""},
  ]);
  assert.match(root.textContent,/Черновик №1/);
  button("Открыть тестовые партии из черновика").click();
  await tick();
  assert.equal(requests.find(r=>r.action==="opening_trial_start").revision,1);
  assert.match(root.textContent,/Партий 1/);
  assert.match(root.textContent,/Тестовые партии не участвуют в заказах и финансовой сводке/);
  assert.equal(requests.filter(r=>r.action==="post").length,0);
  w.document.documentElement.lang="vi";
  button("Готовая продукция").click();
  button("Ингредиенты").click();
  button("Kiểm tra tồn kho").click();
  await tick();
  assert.match(root.textContent,/Thịt xay/);
  assert.match(root.textContent,/Chưa định giá/);
  w.document.documentElement.lang="en";
  button("Готовая продукция").click();
  button("Ингредиенты").click();
  button("Review stock").click();
  await tick();
  assert.match(root.textContent,/Mince/);
  assert.match(root.textContent,/Of these, unvalued 1/);
  w.document.documentElement.lang="ru";
  assert.match(root.querySelector("[data-umma-ai-assistant] summary").textContent,/UMMA AI/);
  assert.equal(button("Записать голос").disabled,true,"Unsupported browser leaves manual text available");
  const parser=w.ummaAiDraft.parse;
  const testCatalog=[
    {id:"onion",name_ru:"Лук",name_vi:"Hành tây",base_unit:"kg",item_type:"raw_material"},
    {id:"manty",name_ru:"Манты",base_unit:"pcs",item_type:"finished_good"}
  ];
  const onion=parser("поступило пять килограммов лука",testCatalog,"owner").draft.lines[0];
  assert.equal(onion.itemId,"onion");assert.equal(onion.quantity,5);assert.equal(onion.unit,"kg");assert.equal(onion.unitCost,undefined);
  const priced=parser("поступило пять кг лука по двадцать пять тысяч донгов за кг",testCatalog,"owner").draft.lines[0];
  assert.equal(priced.unitCost,25000);
  const manty=parser("приготовили двадцать мантов",testCatalog,"kitchen").draft;
  assert.equal(manty.lines[0].quantity,20);assert.equal(manty.lines[0].unit,"pcs");assert.equal(manty.usageBasis,"unknown");
  assert.match(parser("приготовили двадцать мантов",[{...testCatalog[1],base_unit:"portion"}],"kitchen").question,/Уточните единицу/);
  assert.match(parser("поступило пять килограммов лука",testCatalog,"kitchen").question,/только владелец/);
  assert.match(parser("приготовили двадцать мантов",[...testCatalog,{...testCatalog[1],id:"second"}],"kitchen").question,/Несколько позиций/);
  assert.equal(parser("received 5 kg hành tây",testCatalog,"manager").draft.lines[0].quantity,5);

  const beforeApi=requests.length;
  root.querySelector("textarea").value="приготовили двадцать штук самсы";
  button("Разобрать").click();
  assert.equal(requests.length,beforeApi);
  assert.equal(button("Провести").closest("form").querySelector('.owner-line input').value,"20");
  assert.match(button("Провести").closest("form").textContent,/сырьё не будет списано/);
  button("Провести").click();
  assert.equal(requests.filter(r=>r.action==="post").length,0);
  button("Отмена").click();
  root.querySelector("textarea").value="поступило пять килограммов риса";
  button("Разобрать").click();
  assert.equal(requests.length,beforeApi);
  assert.match(button("Провести").closest("form").textContent,/Цена не указана/);
  button("Отмена").click();
  root.querySelector("textarea").value="приготовили двадцать порций супа";
  button("Разобрать").click();
  assert.match(root.querySelector('[role="status"]').textContent,/Не найдена точная позиция/);
  assert.equal(button("Провести"),undefined);
  assert.equal(requests.length,beforeApi);
  root.querySelector("textarea").value="20 кг риса";
  button("Расширенный AI-разбор").click();
  await tick();
  assert.match(root.querySelector(".owner-review").textContent,/onerror/);
  assert.equal(root.querySelector('img[src="x"]'),null);
  button("Провести").click();
  assert.equal(requests.filter(r=>r.action==="post").length,0);
  const confirm=root.querySelector('input[type="checkbox"]');
  assert.ok(confirm);
  confirm.checked=true;
  button("Провести").click();
  await tick();
  button("Проверить и повторить проведение").click();
  await tick();
  const posts=requests.filter(r=>r.action==="post");
  assert.equal(posts.length,2);
  assert.deepEqual(posts[0],posts[1]);
  assert.match(root.querySelector('[role="status"]').textContent,/500[\s\u00a0]000/);
  root.querySelector("textarea").value="привезли двадцать кг риса по 25000 VND за кг";
  button("Разобрать").click();
  button("Провести").closest("form").querySelector('input[type="checkbox"]').checked=true;
  button("Провести").click();
  await tick();
  const localPost=requests.filter(r=>r.action==="post").at(-1);
  assert.equal(localPost.confirmed,true);
  assert.equal(localPost.payload.source,"text");
  assert.deepEqual(localPost.payload.lines,[{itemId:"rice",quantity:"20",unit:"kg",unitCost:"25000",label:"Рис"}]);

  button("Инвентаризация").click();
  const picker=button("Провести").closest("form").querySelector("select");
  picker.value="full";
  picker.dispatchEvent(new w.Event("change",{bubbles:true}));
  assert.equal(root.querySelectorAll(".owner-line").length,3);
  button("Отмена").click();
  button("Готовая продукция").click();
  assert.match(root.querySelector(".owner-table").textContent,/Самса/);
  assert.doesNotMatch(root.querySelector(".owner-table").textContent,/Рис/);
  button("Производство").click();
  assert.match(root.querySelector(".owner-batch").textContent,/−10 шт/);
  assert.match(root.querySelector(".owner-batch").textContent,/\+1 кг/);
  button("Взять партию за основу техкарты").click();
  const draft=[...root.querySelectorAll(".owner-line input")].map(i=>i.value);
  assert.deepEqual(draft,["90","10"]);
  button("Отмена").click();
  button("Поставщики").click();
  await tick();
  assert.match(root.textContent,/Басмати/);
  assert.match(root.textContent,/Zalo не подключён/);
  button("Настроить").click();
  const limits=[...root.querySelectorAll(".owner-card input[type=number]")];
  limits[0].value="5";
  limits[1].value="15";
  button("Сохранить").click();
  await tick();
  assert.deepEqual(requests.find(r=>r.action==="supplier_save").payload,
    {kind:"link",id:"basmati",itemId:"rice",minimum:"5",target:"15"});
  button("Закупки").click();
  await tick();
  let purchases=root.querySelector(".owner-purchases");
  assert.equal(purchases.querySelectorAll(".owner-receipt").length,3);
  assert.match(purchases.querySelector(".owner-purchase-total").textContent,/1[\s\u00a0]433[\s\u00a0]000/);
  const firstReceipt=purchases.querySelector(".owner-receipt");
  assert.match(firstReceipt.querySelector("summary").textContent,/MM Mega Market.*02\.12\.2026.*Рис · 20 кг/);
  assert.match(firstReceipt.querySelector("table").textContent,/Gạo.*25[\s\u00a0]000/);
  const search=purchases.querySelector('input[type="search"]');
  search.value="gao mm-102";
  search.dispatchEvent(new w.Event("input",{bubbles:true}));
  assert.equal(purchases.querySelectorAll(".owner-receipt").length,1);
  const supplier=purchases.querySelector("select");
  supplier.value="supplier:Vinamilk";
  supplier.dispatchEvent(new w.Event("change",{bubbles:true}));
  assert.match(purchases.textContent,/По этим фильтрам закупок не найдено/);
  search.value="";
  search.dispatchEvent(new w.Event("input",{bubbles:true}));
  assert.match(purchases.querySelector(".owner-receipt summary").textContent,/Vinamilk.*Молоко · 24 л/);
  const day=purchases.querySelector('input[type="date"]');
  day.value="2026-12-01";
  day.dispatchEvent(new w.Event("change",{bubbles:true}));
  await tick();
  assert.equal(requests.at(-1).historyDate,"2026-12-01");
  purchases=root.querySelector(".owner-purchases");
  assert.equal(purchases.querySelectorAll(".owner-receipt").length,1);
  assert.equal(purchases.querySelector("select").value,"supplier:Vinamilk");
  button("Производство").click();
  await tick();
  assert.equal(requests.at(-1).historyDate,undefined);
  assert.match(root.querySelector(".owner-batch").textContent,/Самса/);
  button("Закупки").click();
  await tick();
  assert.equal(root.querySelector('.owner-purchases input[type="date"]').value,"2026-12-01");
  button("Сбросить фильтры").click();
  await tick();
  assert.equal(root.querySelectorAll(".owner-receipt").length,3);
  data.role="kitchen";
  button("Обновить").click();
  await tick();
  assert.equal(button("Закупки").hidden,true);
  root.querySelector("textarea").value="поступило пять килограммов риса";
  button("Разобрать").click();
  assert.match(root.querySelector('[role="status"]').textContent,/только владелец или менеджер/);
  assert.equal(button("Провести"),undefined);
  assert.equal(root.querySelector(".owner-purchases"),null);
  data.role="manager";
  button("Обновить").click();
  await tick();
  button("Ингредиенты").click();
  assert.equal(button("Проверить остатки"),undefined);
  data.role="owner";
  data.centralDispatch=true;
  data.dispatchTargets=[{id:"cafe",name:"HALAL UMMA"},{id:"next",name:"Вторая точка"}];
  Object.assign(data.stock.find(s=>s.id==="samsa"),{linked_product_id:"menu-samsa",kitchen:25});
  button("Обновить").click();
  await tick();
  button("Готовая продукция").click();
  assert.match(root.textContent,/Точка продаж \/ центральная кухня/);
  button("Передать на точку").click();
  const dispatchForm=button("Провести").form;
  const selects=dispatchForm.querySelectorAll("select");
  selects[0].value="next";
  selects[1].value="samsa";
  selects[1].dispatchEvent(new w.Event("change",{bubbles:true}));
  dispatchForm.querySelector('input[type=number]').value="7";
  dispatchForm.querySelector('input[type=checkbox]').checked=true;
  dispatchForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
  await tick();
  assert.deepEqual(requests.find(r=>r.action==="post"&&r.payload.kind==="dispatch").payload,
    {kind:"dispatch",source:"manual",destinationId:"next",lines:[{itemId:"samsa",quantity:"7",unit:"pcs"}]});
  console.log("PASS central dispatch UI: separate balances, target selection and confirmed transfer.");
  console.log("PASS owner UI: inventory, safe invoice review, explicit confirmation, exact replay, purchase filters, receipt access and multilingual owner-only stock review.");
} finally {w.close();}
