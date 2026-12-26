import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {customerCatalogItem,customerReadyCatalog} from '../supabase/functions/_shared/cafe-customer-catalog.ts';
import {verifyCatalogStaff} from '../supabase/functions/_shared/cafe-catalog-staff-auth.ts';
import {sha256} from '../supabase/functions/_shared/web-staff-auth.ts';

const hiddenSku=[
 'SHURPA-EXTRA-LAMB','SHASHLIK-LAMB-PLATE','LYULYA-PLATE',
 'GRILLED-WINGS-4-PLATE','GRILLED-WINGS-UMMA-16'
];
const hiddenId=[
 '6026b30e-040b-4999-a07f-a8dfde30ac54','06d3b549-3479-4d74-a2bc-c94e5638c1d0',
 'ab7cd028-c756-46a8-8878-ae9e42b375fa','54b97511-2ac5-4a28-98c7-637860b133f1',
 'e8db66e6-fd7b-4ac7-b448-8267dcaa19c4'
];
const wing={id:'qa-wings',sku:'UMMA-CAFE-GRILLED-CHICKEN-WINGS',price_vnd:12345};
const rows=[wing,...hiddenSku.map((sku,i)=>({id:'qa-sku-'+i,sku:'UMMA-CAFE-'+sku,price_vnd:12345})),...hiddenId.map(id=>({id,price_vnd:12345})),{id:'qa-variant',variantOf:hiddenId[0]}];
const location='qa-location', stock=rows.map(({id})=>({product_id:id,location_id:location,quantity:5}));
const token='web:'+'a'.repeat(64),courier='web:'+'b'.repeat(64);
const goodHash=await sha256(token.slice(4)),badHash=await sha256(courier.slice(4));
let writes=0, calls=0;
const dataFor={
 products:rows.map(p=>({...p,is_active:true})), inventory:stock, locations:[{id:location,name:'QA Cafe',ready_stock_enabled:true,is_active:true}], umma_runtime_settings:[{inventory_control_enabled:true}],
 cafe_web_sessions:[{actor_id:11,token_hash:goodHash},{actor_id:12,token_hash:badHash}],
 cafe_web_accounts:[{actor_id:11,active:true},{actor_id:12,active:true}],
 telegram_users:[{telegram_id:11,role:'employee',is_active:true},{telegram_id:12,role:'employee',is_active:true}],
 cafe_staff:[{telegram_id:11,location_id:location,staff_role:'cashier',is_active:true},{telegram_id:12,location_id:location,staff_role:'courier',is_active:true}]
};
function query(table){
 let data=dataFor[table]||[];
 const q={select(){return q;},eq(key,value){if(['telegram_id','actor_id','token_hash','is_active'].includes(key))data=data.filter(r=>r[key]===value);return q;},
 is(){return q;},gt(){return q;},order(){return q;},maybeSingle(){return Promise.resolve({data:data[0]??null});},
 then(resolve){return Promise.resolve({data}).then(resolve);},insert(){writes++;throw Error('Unexpected write');}};
 return q;
}
const db={from:query,async rpc(name){calls++;if(name==='cafe_ready_catalog')return{data:{ok:true,products:rows}};assert.equal(name,'cafe_assortment_catalog');return{data:rows.map(({id})=>({id,hidden:false,selling:true}))};}};
const load=path=>{
 let handler;vm.runInNewContext(stripTypeScriptTypes(readFileSync(path,'utf8').replace(/^import .*;\n/gm,'')),{
  Deno:{serve:fn=>handler=fn,env:{get:()=> 'test'}},createClient:()=>db,customerCatalogItem,customerReadyCatalog,verifyCatalogStaff,Response,Request,URL,console
 });return handler;
};
const menu=load('supabase/functions/cafe-menu/index.ts'), guest=load('supabase/functions/cafe-guest-order/index.ts');
const post=(url,initData,extra={})=>new Request(url,{method:'POST',body:JSON.stringify({action:'staffCatalog',initData,...extra})});
for(const [endpoint,url] of [[menu,'https://qa.invalid/cafe-menu'],[guest,'https://qa.invalid/cafe-guest-order?catalog=1&location='+location]]){
 // An arbitrarily old client receives only the permitted catalog, even with a stale query.
 const response=await endpoint(new Request(url));
 assert.equal(response.status,200);assert.equal(response.headers.get('Cache-Control'),'no-store');
 const publicData=await response.json();assert.deepEqual(publicData.products.map(p=>p.id),[wing.id]);
 if(endpoint===menu){assert.equal(publicData.inventory.length,1);assert.equal(publicData.assortment[location].length,1);}
 const invalid=await endpoint(post(url,'bogus'));assert.equal(invalid.status,401);
 const denied=await endpoint(post(url,courier));assert.equal(denied.status,401);
 const staff=await endpoint(post(url,token,{locationId:location}));assert.equal(staff.status,200);
 const full=await staff.json();assert.deepEqual(full.products.map(p=>p.id),rows.map(p=>p.id));
 if(endpoint===menu)assert.deepEqual(full.readyCatalog.products.map(p=>p.id),rows.map(p=>p.id));
}
assert.equal(writes,0);
console.log('PASS cache-independent public catalog: all five counter-only IDs/SKUs excluded on both GET feeds, authenticated counter sees full catalog/stock, courier and invalid credentials denied, no writes.');
// Service-worker registration is network validated after foreground restore, without reloading an active order.
const listeners={}, docListeners={};let count=0, now=0, registered, reloads=0;
const registration={update(){count++;return Promise.resolve();}};
vm.runInNewContext(readFileSync('js/core/pwa-registration.js','utf8'),{
 navigator:{serviceWorker:{register(url,opts){registered={url:String(url),updateViaCache:opts.updateViaCache};return Promise.resolve(registration);}}},
 document:{hidden:false,baseURI:'https://qa.invalid/app/',addEventListener(n,fn){docListeners[n]=fn;}},
 window:{addEventListener(n,fn){listeners[n]=fn;},location:{reload(){reloads++;}}},URL,Date:{now:()=>now},console
});
await Promise.resolve();assert.deepEqual(registered,{url:'https://qa.invalid/app/umma-menu-sw.js',updateViaCache:'none'});
now=60001;listeners.pageshow();assert.equal(count,1);listeners.online();assert.equal(count,1);now=120002;docListeners.visibilitychange();assert.equal(count,2);assert.equal(reloads,0);
console.log('PASS PWA network revalidation on resume, bounded update checks, no automatic payment/cart reload.');
