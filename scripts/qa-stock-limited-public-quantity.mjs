import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const menu=readFileSync(new URL('../menu/index.html',import.meta.url),'utf8');
const slice=(start,end)=>{const a=menu.indexOf(start),b=menu.indexOf(end,a);assert.ok(a>=0&&b>a);return menu.slice(a,b);};
const id='def936dc-6c57-4b06-ac32-cdf6a736c238';
const product={id,stockManaged:true,available:22};
const products=[product],cart=new Map(),comboDrafts=new Map();
let saved=JSON.stringify([[id,22]]);
const ctx={products,cart,comboDrafts,configurable:null,qty:id=>cart.get(id)||0,
 publishedCombos:()=>[],sessionStorage:{getItem:()=>saved,setItem:(_,value)=>{saved=value;}},cartStorageKey:'cart',
 busy:false,pending:false,breakfastToppingDishes:new Map(),window:{},document:{querySelector:()=>null},
 menuDishes:()=>[],cafeSection:'all',dismissCartFeedback:()=>{},renderCart:()=>{},assert};
vm.createContext(ctx);
vm.runInContext(slice('function stockLeft','function stockSummary')+slice('function readCartDraft','function sectionPlacement')+slice('function change(id,delta,topping)',"document.addEventListener('click',e=>{const b=e.target.closest('[data-change]')"),ctx);
vm.runInContext(`
 const p=products[0];
 for(let i=0;i<22;i++)change(p.id,1);
 assert.equal(qty(p.id),22);
 change(p.id,1);assert.equal(qty(p.id),22);
 change(p.id,-1);assert.equal(qty(p.id),21);
 change(p.id,2);assert.equal(qty(p.id),21);
 change(p.id,1);persistCart();cart.clear();readCartDraft();assert.equal(qty(p.id),22);
 p.available=21;assert.equal(shortages(),true);
 p.available=150;change(p.id,128);assert.equal(qty(p.id),150);
 change(p.id,1);assert.equal(qty(p.id),150);
 persistCart();cart.clear();readCartDraft();assert.equal(qty(p.id),150);
 p.available=0;assert.equal(shortages(),true);
`,ctx);
console.log('PASS stock-limited quantities, 22 and 150 portions, bulk delta, restore, and shortage.');
