import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {randomUUID} from "node:crypto";
const code=fs.readFileSync("js/cafe/recipe-measurements.js","utf8");
const blueprints=code.slice(code.indexOf("const templates="),code.indexOf("// Photos already used"));
const freshCode=code.slice(code.indexOf("const fresh=key=>"),code.indexOf("const api=async"));
const {menuBlueprints,templates,menuKey,fresh}=vm.runInNewContext(blueprints+freshCode+";({menuBlueprints,templates,menuKey,fresh})",{crypto:{randomUUID},smallUnit:u=>u==="kg"?"g":u==="l"?"ml":u,freshLosses:()=>({trimmings:[]})});
assert.equal(menuBlueprints.length,62);
assert.equal(new Set(menuBlueprints.map(b=>b.name)).size,62);
assert.equal(menuBlueprints.filter(b=>b.kind==="variant").length,5);
assert.equal(menuBlueprints.filter(b=>b.kind==="combo").length,2);
assert.equal(menuBlueprints.filter(b=>b.mode==="on_order").length,3);
const direct=menuBlueprints.filter(b=>!["variant","combo"].includes(b.kind));
assert.equal(direct.length,55);
for(const b of direct) {
  const key=menuKey(b.name);
  assert.ok(templates[key],"Missing template: "+b.name);
  assert.ok(templates[key][3].length,"Missing ingredients: "+b.name);
  assert.ok(b.steps.length>=2,"Missing steps: "+b.name);
  const draft=fresh(key);
  assert.equal(draft.outputUnit,"portion");
  assert.equal(draft.outputQuantity,"");
  assert.ok(draft.inputs.every(i=>i.quantity===""&&!i.sourceId));
}
for(const b of menuBlueprints.filter(b=>["combo","variant"].includes(b.kind)))assert.equal(templates[menuKey(b.name)],undefined);
for(const b of menuBlueprints.filter(b=>b.kind==="variant"))assert.ok(direct.some(x=>x.name===b.base),"Missing base: "+b.base);
const stageNames=new Set(Object.entries(templates).filter(([k])=>!k.startsWith("menu:")).map(([,v])=>v[1]));
for(const b of direct)for(const [name,,state] of templates[menuKey(b.name)][3])if(state==="prepared")assert.ok(stageNames.has(name),"Missing stage: "+name+" for "+b.name);
assert.equal(templates["manti-beef"][3].length,8);
assert.equal(templates["cooking-manti-beef"][2],"pcs");
assert.deepEqual(JSON.parse(JSON.stringify(templates[menuKey("Манты с говядиной (4 шт.)")][3][0])),["Манты с говядиной — готовые","pcs","prepared"]);
assert.equal(templates["pilaf"][2],"kg");
assert.equal(templates["shurpa-batch"][2],"kg");
console.log("menu blueprints: 55 independent dishes, 5 shared variants, 2 combos, reusable stages; no fabricated quantities");
// Lightweight DOM/transport smoke test: the owner can navigate the catalogue and open a real form.
class Node {
 constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.dataset={};this.hidden=false;this._text="";this.value="";}
 get textContent(){return this._text+this.children.map(n=>n.textContent??String(n)).join("");}
 set textContent(v){this._text=String(v??"");this.children=[];}
 get childElementCount(){return this.children.length;}
 append(...children){this.children.push(...children);}
 replaceChildren(...children){this._text="";this.children=[...children];}
 insertBefore(node,anchor){const i=this.children.indexOf(anchor);if(i<0)throw Error("missing anchor");this.children.splice(i,0,node);}
 prepend(node){this.children.unshift(node);}
 setAttribute(name,value){this[name]=value;}
 addEventListener(name,fn){this["event_"+name]=fn;}
 scrollIntoView(){}
 focus(){}
}
const memory=new Map();
const document={createElement:tag=>new Node(tag),getElementById:()=>null,addEventListener:()=>{}};
const window={ummaStaffAuth:{actorId:()=>1,credential:()=>"qa"}};
const root=new Node("main");
const requests=[];
vm.runInNewContext(code,{window,document,crypto:{randomUUID},AbortSignal,Intl,localStorage:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v)},confirm:()=>true,fetch:async(_u,opts)=>{requests.push(JSON.parse(opts.body));return {ok:true,json:async()=>({ok:true,data:[]})}}});
window.ummaRecipeMeasurements.mount(root,{locationId:"test",catalog:[],menuLinks:[],standards:[]});
await new Promise(r=>setTimeout(r,5));
const all=(n,filter)=>[...(filter(n)?[n]:[]),...n.children.flatMap(child=>child instanceof Node?all(child,filter):[])];
assert.ok(root.textContent.includes("0 / 55 утверждено"));
const nav=all(root,n=>n.className==="recipe-simple-nav")[0];
assert.equal(nav.children.length,4);
const createPanel=all(root,n=>n.className==="recipe-simple-create")[0];
const savedPanel=all(root,n=>n.className==="recipe-history")[0];
assert.equal(createPanel.hidden,false);assert.equal(savedPanel.hidden,true);
nav.children[1].onclick();assert.equal(createPanel.hidden,true);assert.equal(savedPanel.hidden,false);
nav.children[2].onclick();assert.equal(savedPanel.hidden,true);
nav.children[3].onclick();assert.match(root.textContent,/Незавершённых карт нет/);
nav.children[0].onclick();assert.equal(createPanel.hidden,false);
const dish=all(root,n=>n.className==="recipe-simple-type")[0];dish.onclick();
const search=all(root,n=>n.tagName==="INPUT"&&n["aria-label"]==="Поиск техкарты по меню")[0];
assert.ok(search);
search.value="Дамлама с мясом";search.oninput();
const card=all(root,n=>n.className==="owner-card"&&n.children.some(c=>c._text==="Дамлама с мясом"))[0];
assert.ok(card);
all(card,n=>n.tagName==="BUTTON"&&n.textContent==="Начать замер")[0].onclick();
const form=all(root,n=>n.tagName==="FORM")[0];
assert.equal(form.hidden,false);
assert.match(form.textContent,/Дамлама с мясом/);
assert.match(form.textContent,/Фактический выход всей партии/);
assert.ok(requests.every(r=>r.action!=="save"),"Opening templates must not create fake measurements");
all(form,n=>n.tagName==="BUTTON"&&n.textContent==="Сменить")[0].onclick();
assert.equal(form.hidden,true);
console.log("menu blueprint catalogue: search, open draft, return without recording fake quantities OK");
