import {JSDOM} from "jsdom";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";

const source=readFileSync("staff.html","utf8").replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,"");
const dom=new JSDOM(source,{runScripts:"outside-only",url:"https://qa.invalid/staff.html?work=owner-manager"});
const {window:w}=dom;
const root=w.document.getElementById("webOwnerManager");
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
  let lost=false,supplyLost=false;
  const supplyDrafts=[];
  w.confirm=()=>true;
  w.fetch=async(_url,options)=>{
    assert.equal(options.headers["x-umma-staff"],"web:qa");
    const request=JSON.parse(options.body);
    requests.push(request);
    if(request.action==="stocktake_draft"){
      if(request.operation==="prepare")return Response.json({ok:true,data:{draft_id:"qa-stocktake",revision:0,status:"draft",lines:[]}});
      if(request.operation==="save")return Response.json({ok:true,data:{draft_id:"qa-stocktake",revision:1,status:"draft",lines:request.payload.lines}});
    }
    if(request.action==="location_controls")return Response.json({ok:true,data:{from_date:"2026-11-23",through_date:"2026-12-22",locations:[
      {name:"Current cafe",active:true,current_operating_model:"owned",metrics:{completed_orders:3,completed_order_total_vnd:300000,confirmed_receipts_vnd:300000,recorded_refunds_vnd:0,recorded_expenses_vnd:10000,positive_stock_items:2,missing_cost_items:1,stock_anomalies:0,known_stock_value_vnd:50000}},
      {name:"Demo Paramount",code:"VN-DEMO-002",active:false,current_operating_model:"unassigned",metrics:null}
    ]}});
    if(request.action==="supply_drafts"){
      if(request.operation==="list")return Response.json({ok:true,data:{
        outlets:[{code:"VN-DEMO-002",display_name:"Demo Outlet",country:"Vietnam",city:"Demo",status:"planned",location_id:null}],
        sources:[{id:"cafe",name:"Demo Kitchen",country:"Vietnam",city:"Demo"}],
        items:[{id:"rice",name_ru:"Рис",base_unit:"kg"}],drafts:supplyDrafts
      }});
      if(request.operation==="create"){
        const p=request.payload;
        if(!supplyDrafts.some(d=>d.id===p.id))supplyDrafts.push({...p,status:"draft",created_at:"2026-12-02T00:00:00Z",lines:p.lines.map(li=>({...li,name_ru:"Рис",base_unit:"kg"}))});
        if(!supplyLost){supplyLost=true;throw Error("Связь прервалась");}
        return Response.json({ok:true,data:{id:p.id,status:"draft"}});
      }
      if(request.operation==="cancel"){
        supplyDrafts.find(d=>d.id===request.payload.id).status="cancelled";
        return Response.json({ok:true,data:{id:request.payload.id,status:"cancelled"}});
      }
    }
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
      return Response.json({ok:true,data:{kind:"purchase",total:500000}});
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
  assert.equal(requests.some(r=>r.action==="supply_drafts"),false);
  assert.equal(requests.some(r=>r.action==="stocktake_draft"),false);
  button("Открыть ведомость").click();
  await tick();
  const stocktake=button("Открыть ведомость").closest("section"), countForm=stocktake.querySelector("form");
  const [areaInput,nameInput,batchInput,noteInput]=countForm.querySelectorAll('input[type="text"]');
  areaInput.value="Кухня";nameInput.value="Рис";
  countForm.querySelector('input[type="datetime-local"]').value="2026-12-21T20:00";
  countForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
  await tick();
  assert.equal(requests.some(r=>r.action==="stocktake_draft"&&r.operation==="save"),false);
  countForm.querySelector('input[type="number"]').value="0";
  countForm.dispatchEvent(new w.Event("submit",{bubbles:true,cancelable:true}));
  await tick();
  const countRequest=requests.find(r=>r.action==="stocktake_draft"&&r.operation==="save");
  assert.equal(countRequest.payload.lines[0].quantity,0);
  assert.equal(countRequest.payload.lines[0].observed_at,"2026-12-21T20:00:00+07:00");
  assert.match(stocktake.textContent,/Рис · 0 kg/);
  assert.equal(requests.some(r=>r.action==="post"),false);
  assert.equal(requests.some(r=>r.action==="location_controls"),false);
  button("Показать показатели").click();
  await tick();
  assert.equal(requests.find(r=>r.action==="location_controls").days,30);
  const control=button("Показать показатели").closest("section");
  assert.match(control.textContent,/Current cafe/);
  assert.match(control.textContent,/Demo Paramount/);
  assert.match(control.textContent,/Нет данных учёта/);
  assert.match(control.textContent,/Позиций без себестоимости1/);
  button("Открыть заявки").click();
  await tick();
  const supply=button("Открыть заявки").closest("section");
  const [dest,from,item]=supply.querySelectorAll("select");
  assert.equal(dest.value,"VN-DEMO-002");
  from.value="cafe";item.value="rice";
  supply.querySelector('input[type="number"]').value="2";
  button("Сохранить черновик").click();
  await tick();
  assert.equal(supplyDrafts.length,1);
  button("Повторить сохранение").click();
  await tick();
  const createCalls=requests.filter(r=>r.action==="supply_drafts"&&r.operation==="create");
  assert.equal(createCalls.length,2);
  assert.deepEqual(createCalls[0].payload,createCalls[1].payload);
  assert.equal(supplyDrafts.length,1);
  assert.match(supply.textContent,/Рис · 2 кг/);
  button("Отменить").click();
  await tick();
  assert.equal(supplyDrafts[0].status,"cancelled");
  assert.equal(requests.filter(r=>r.action==="post").length,0);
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
  root.querySelector("textarea").value="20 кг риса";
  button("Разобрать").click();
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
  assert.equal(root.querySelector(".owner-purchases"),null);
  data.role="manager";
  button("Обновить").click();
  await tick();
  button("Ингредиенты").click();
  assert.equal(button("Проверить остатки"),undefined);
  assert.equal(button("Открыть заявки"),undefined);
  console.log("PASS owner UI: inventory, safe invoice review, explicit confirmation, exact replay, purchase filters, receipt access and multilingual owner-only stock review.");
} finally {w.close();}
