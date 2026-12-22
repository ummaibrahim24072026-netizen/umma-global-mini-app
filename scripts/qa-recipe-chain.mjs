import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const s=fs.readFileSync("js/cafe/owner-manager.js","utf8");
const context=vm.createContext({data:{stock:[
  {id:"oil",name_ru:"Масло",base_unit:"l",item_type:"raw_material",unit_cost:40000,kitchen_cost:40000},
  {id:"onion",name_ru:"Лук репчатый крупный",base_unit:"kg",item_type:"raw_material"},
  {id:"meat",name_ru:"Говядина",base_unit:"kg",item_type:"raw_material",unit_cost:250000,kitchen_cost:250000},
  {id:"flour",name_ru:"Мука",base_unit:"kg",item_type:"raw_material",unit_cost:20000,kitchen_cost:20000},
  {id:"fill",name_ru:"Начинка для мантов с говядиной",base_unit:"kg",item_type:"semi_finished",kitchen_cost:250000},
  {id:"dough",name_ru:"Тесто для мантов",base_unit:"kg",item_type:"semi_finished",kitchen_cost:20000},
  {id:"raw",name_ru:"Манты с говядиной — сырые",base_unit:"pcs",item_type:"semi_finished",kitchen_cost:20400},
  {id:"dish",name_ru:"Манты с говядиной",base_unit:"portion",item_type:"finished_good",linked_product_id:"menu"},
],standards:[
  {output_id:"fill",yield:1,rows:[{itemId:"meat",quantity:1}]},
  {output_id:"dough",yield:1,rows:[{itemId:"flour",quantity:1}]},
  {output_id:"raw",yield:1,rows:[{itemId:"fill",quantity:.08},{itemId:"dough",quantity:.02}]}
]}});
const u=vm.runInContext(`
 const catalog=id=>data.stock.find(s=>s.id===id);
 const normalize=value=>String(value??"").trim().toLowerCase().replaceAll("ё","е");
 const byItem=rows=>new Map(rows.map(r=>[r.itemId,Number(r.quantity)]));
 const roundQty=value=>Math.round(value*1e9)/1e9;
 ${s.slice(s.indexOf("  function calc("),s.indexOf("  function table("))}
 ${s.slice(s.indexOf("  const latestStandard="),s.indexOf("  function approveMeasurement("))}
 ;({measurementInputs,sameStandard,estimateRecipeCost,ledgerQty})
`,context);
const fill={id:"f",name:"Начинка для мантов с говядиной",kind:"filling",output_quantity:1000,output_unit:"g",inputs:[{source:"stock",sourceId:"meat",quantity:1000,unit:"g"}]};
const dough={id:"d",name:"Тесто для мантов",kind:"dough",output_quantity:1,output_unit:"kg",inputs:[{source:"stock",sourceId:"flour",quantity:1,unit:"kg"}]};
const raw={id:"r",name:"Манты с говядиной — сырые",kind:"forming",output_quantity:100,output_unit:"pcs",inputs:[{source:"measurement",sourceId:"f",quantity:8000,unit:"g"},{source:"measurement",sourceId:"d",quantity:2000,unit:"g"}]};
const dish={id:"m",name:"Манты с говядиной",kind:"cooking",output_quantity:25,output_unit:"portion",inputs:[{source:"measurement",sourceId:"r",quantity:100,unit:"pcs"}]};
const json=x=>JSON.parse(JSON.stringify(x));
assert.deepEqual(json(u.measurementInputs(raw,[fill,dough])),[{itemId:"fill",quantity:8},{itemId:"dough",quantity:2}]);
assert.deepEqual(json(u.measurementInputs(dish,[fill,dough,raw])),[{itemId:"raw",quantity:100}]);
assert.equal(u.estimateRecipeCost(u.measurementInputs(raw,[fill,dough]),"kitchen"),2040000);
assert.equal(u.estimateRecipeCost(u.measurementInputs(dish,[fill,dough,raw]),"kitchen")/25,81600);
assert.equal(u.estimateRecipeCost(u.measurementInputs(raw,[fill,dough]),"main"),null);
assert.equal(u.measurementInputs(raw,[fill]),null);
assert.equal(u.measurementInputs(raw,[{...fill,output_quantity:900},dough]),null);
assert.equal(u.measurementInputs({...fill,inputs:[{source:"stock",sourceId:"meat",quantity:.0014,unit:"kg"}]}),null);
assert.deepEqual(json(u.measurementInputs({...fill,inputs:[{source:"stock",sourceId:"oil",unit:"g",quantity:374,densityGml:.9,baseUnit:"l",baseQuantity:374/.9/1000}]})),[{itemId:"oil",quantity:.416,exactQuantity:.415555556}]);
assert.equal(u.measurementInputs({...fill,inputs:[{source:"stock",state:"clean",sourceId:"onion",quantity:5400,unit:"g"}]}),null);
assert.equal(u.measurementInputs({...fill,kind:"prep",prep_breakdown:{trimmings:[{quantityG:50}]}}),null);
assert.equal(u.measurementInputs({...fill,inputs:[{source:"stock",sourceId:"dish",quantity:1,unit:"portion"}]}),null);
console.log("recipe chain: measured links, ledger precision, cost carry-forward and missing-cost handling OK");
