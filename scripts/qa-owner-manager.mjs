import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {randomUUID} from "node:crypto";
import assert from "node:assert/strict";

const native=process.env.UMMA_OWNER_QA_PG==="1";
const connections=[];
let db;
if(native){
  const {default:pg}=await import("pg");
  const config={host:"127.0.0.1",port:5432,database:"umma_owner_qa",user:"postgres",password:"owner_manager_fixture"};
  for(let i=0;i<3;i++){const connection=new pg.Client(config);await connection.connect();connections.push(connection);}
  db={query:(sql,args)=>connections[0].query(sql,args),exec:sql=>connections[0].query(sql),close:()=>Promise.all(connections.map(c=>c.end()))};
}else db=new PGlite();
const [cafe,product,rice,plov]=Array.from({length:4},()=>randomUUID());
const q=(sql,args=[])=>db.query(sql,args);
const result=async(sql,args=[])=>(await q(sql,args)).rows[0].result;
const row=(itemId,quantity,unit,more={})=>({itemId,quantity,unit,...more});
const post=(payload,key=randomUUID(),actor=10)=>result("select cafe_owner_post($1,$2,$3,$4::jsonb) result",
  [actor,cafe,key,JSON.stringify({source:"manual",...payload})]);
const dashboard=(actor=10)=>result("select cafe_owner_dashboard($1,$2,7) result",[actor,cafe]);
const balance=async id=>(await dashboard()).stock.find(s=>s.id===id);
const day=new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Ho_Chi_Minh"}).format(new Date());
try{
  await db.exec(readFileSync("tests/fixtures/supabase-public-schema.sql","utf8"));
  await db.exec("create role anon;create role authenticated;create role service_role;create schema if not exists auth;create function auth.role() returns text language sql as $$select 'service_role'::text$$;create schema if not exists umma_private;create schema cron;create function cron.schedule(text,text,text) returns bigint language sql as $$select 1::bigint$$;");
  await db.exec("create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));create table public.market_product_variants(stock_item_id uuid);create table public.cafe_order_refunds(order_id uuid);");
  await q("insert into locations(id,name,location_type) values($1,'QA cafe','cafe')",[cafe]);
  await db.exec("insert into telegram_users(telegram_id,role) values(10,'super_admin'),(11,'employee'),(12,'employee'),(13,'employee');insert into umma_runtime_settings(id,inventory_control_enabled) values(true,false);");
  await q("insert into cafe_staff(telegram_id,location_id,staff_role,can_accept_payments) values(11,$1,'cashier',true),(12,$1,'kitchen',false),(13,$1,'manager',true)",[cafe]);
  await q("insert into products(id,name_ru,name_vi,name_en,product_type,price_vnd) values($1,'Плов','Cơm','Plov','cafe',120000)",[product]);
  await db.exec(readFileSync("supabase/proposals/cafe-lifecycle-hardening.sql","utf8"));
  await db.exec("alter table umma_runtime_settings add column cafe_reset_epoch uuid;create function cafe_guest_order_status(uuid,uuid) returns jsonb language plpgsql as $$declare v_order cafe_orders%rowtype;begin return jsonb_build_object('status',v_order.status);end$$;alter table products add column catalog_preview boolean not null default false;alter table cafe_orders add column source_module text not null default 'cafe';");
  await db.exec(readFileSync("supabase/proposals/cafe-ready-stock.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261123155657_cafe_owner_manager.sql","utf8"));
  await db.exec("alter table cafe_order_items add column preorder_batch_revision uuid;");
  await db.exec(readFileSync("supabase/migrations/20261127033208_cafe_menu_combos.sql","utf8"));
  await db.exec(readFileSync("supabase/migrations/20261202072831_cafe_warehouse_production.sql","utf8"));
  await q("insert into stock_items(id,name_ru,item_type,base_unit,linked_product_id) values($1,'Рис','raw_material','kg',null),($2,'Плов','finished_good','portion',$3)",[rice,plov,product]);
  await q("update locations set ready_stock_enabled=true where id=$1",[cafe]);
  assert.equal(Number(await result("select umma_private.owner_quantity('1.25','portion','portion',false) result")),1.25);
  await assert.rejects(result("select umma_private.owner_quantity('1.25','pcs','pcs',false) result"),/точность/);
  await assert.rejects(dashboard(11),/Нет доступа/);
  await assert.rejects(post({kind:"mode",mode:"C"},randomUUID(),13),/Недостаточно прав/);
  assert.equal(await result("select has_function_privilege('anon','cafe_owner_post(bigint,uuid,uuid,jsonb)','execute') result"),false);
  const key=randomUUID();
  const purchase={kind:"purchase",source:"voice",date:day,supplier:"QA",lines:[row(rice,20,"kg",{unitCost:25000})]};
  const receipt=await post(purchase,key);
  assert.equal(receipt.total,500000);
  assert.deepEqual(await post(purchase,key),receipt);
  assert.equal((await balance(rice)).quantity,20);
  const hash="a".repeat(64);
  const invoice={...purchase,source:"invoice",hash,number:"A",delivery:10000,total:60000,lines:[row(rice,2000,"g",{unitCost:25,lineTotal:50000})]};
  await assert.rejects(post(invoice),/оригинал/);
  await q("insert into storage.objects values('cafe-owner-invoices',$1)",[cafe+"/"+hash]);
  await post(invoice);
  await assert.rejects(post(invoice),/уже зарегистрирована/);
  assert.equal((await balance(rice)).quantity,22);
  const transfer={kind:"transfer",lines:[row(rice,5,"kg")]};
  const transferId=randomUUID();
  if(native){
    const [,first,second]=connections;
    const sql="select cafe_owner_post($1,$2,$3,$4::jsonb) result";
    const params=[12,cafe,transferId,JSON.stringify({source:"manual",...transfer})];
    await first.query("begin");
    const posted=(await first.query(sql,params)).rows[0].result;
    let settled=false;
    const replay=second.query(sql,params).finally(()=>{settled=true;});
    await new Promise(resolve=>setTimeout(resolve,70));
    assert.equal(settled,false,"A separate staff connection must wait for the open transaction");
    await first.query("commit");
    assert.deepEqual((await replay).rows[0].result,posted);
    console.log("PASS native PostgreSQL: simultaneous transfer replay records one movement pair.");
  }else await Promise.all([post(transfer,transferId,12),post(transfer,transferId,12)]);
  assert.equal((await balance(rice)).quantity,17);
  assert.equal((await balance(rice)).kitchen,5);
  await assert.rejects(post({kind:"count",lines:[row(rice,17,"kg",{expected:22})]}),/изменился/);
  await post({kind:"count",full:true,lines:[row(rice,17,"kg",{expected:17}),row(rice,5,"kg",{expected:5,area:"kitchen"}),row(plov,0,"portion",{expected:0})]});
  assert.ok((await dashboard()).initialCount);
  const batch={kind:"production",lines:[row(plov,10,"portion")],inputs:[row(rice,1,"kg")]};
  assert.ok((await post(batch)).total>25000);
  await post(batch);
  assert.equal((await dashboard()).norms[0].quantity,0.1);
  const order=(await result("select create_cafe_staff_order(11,$1,$2::jsonb,'pickup','QA',null,null,'cash') result",
    [cafe,JSON.stringify([{productId:product,quantity:2}])])).order;
  for(const state of ["confirmed","preparing","ready"]) await result("select update_cafe_order_status($1,12,$2) result",[order.id,state]);
  await result("select update_cafe_order_payment_cash($1,11,'paid',null,240000,0) result",[order.id]);
  await result("select update_cafe_order_status($1,11,'completed') result",[order.id]);
  assert.equal((await balance(plov)).quantity,18);
  assert.equal((await balance(rice)).kitchen,3);
  assert.equal((await dashboard()).sales.portions,2);
  assert.equal((await dashboard()).sales.unpricedPortions,0);
  assert.ok((await dashboard()).sales.knownCost>5000);
  assert.ok((await dashboard()).sales.grossProfit>0);
  await post({kind:"reorder",itemId:rice,leadDays:1,shelfDays:5});
  assert.equal((await dashboard()).reorder[0].leadDays,1);
  await post({kind:"waste",area:"kitchen",note:"Порча",lines:[row(rice,0.5,"kg")]});
  assert.equal((await balance(rice)).kitchen,2.5);
  assert.equal((await post({kind:"production",lines:[row(plov,3,"portion")]})).total,null);
  for(let i=0;i<2;i++){
    const before=await balance(rice), ready=await balance(plov);
    await post({kind:"count",full:true,lines:[row(rice,before.quantity,"kg",{expected:before.quantity}),
      row(rice,before.kitchen,"kg",{expected:before.kitchen,area:"kitchen"}),row(plov,ready.quantity,"portion",{expected:ready.quantity})]});
    await post({kind:"production",lines:[row(plov,10,"portion")]});
    const counted=await balance(rice), after=await balance(plov);
    await post({kind:"count",full:true,lines:[row(rice,counted.quantity,"kg",{expected:counted.quantity}),
      row(rice,counted.kitchen-0.5,"kg",{expected:counted.kitchen,area:"kitchen"}),row(plov,after.quantity,"portion",{expected:after.quantity})]});
  }
  assert.equal((await dashboard()).norms[0].observations,4);
  await post({kind:"transfer",lines:[row(rice,1,"kg")]});
  await post({...batch,kind:"recipe"});
  await post({kind:"mode",mode:"C"});
  assert.equal((await post({kind:"production",lines:batch.lines})).usedRecipe,true);
  assert.equal((await balance(rice)).kitchen,1.5);
  await assert.rejects(post({kind:"production",lines:[row(plov,200,"portion")]}),/Недостаточно/);
  assert.equal((await balance(plov)).quantity,51);
  const side=randomUUID();
  await q("insert into products(id,name_ru,name_vi,name_en,product_type,price_vnd) values($1,'Салат','Rau','Salad','cafe',50000)",[side]);
  await q("insert into inventory(location_id,product_id,quantity,reserved_quantity,ready_stock_confirmed,ready_stock_state,is_available) values($1,$2,5,0,true,'ready',true) on conflict(location_id,product_id) do update set quantity=5,reserved_quantity=0,ready_stock_confirmed=true,ready_stock_state='ready',is_available=true",[cafe,side]);
  await q("insert into umma_private.owner_ready_cost(location_id,product_id,quantity,unit_cost,event_type) values($1,$2,51,10000,'valuation'),($1,$3,5,5000,'valuation')",[cafe,product,side]);
  const combo=await result("select cafe_combo_save($1,null,$2::jsonb) result",[cafe,JSON.stringify({
    nameRu:"Набор",nameEn:"Combo",nameVi:"Combo",imageUrl:"https://example.com/combo.webp",price:90000,published:true,
    components:[{productId:product,portions:0.5,weightG:150},{productId:side,portions:1,weightG:100}],
  })]);
  const mixed=(await result("select create_cafe_staff_order(11,$1,$2::jsonb,'pickup','QA',null,null,'cash') result",
    [cafe,JSON.stringify([{productId:combo,quantity:1},{productId:product,quantity:1}])])).order;
  const priorSales=(await dashboard()).sales;
  for(const state of ["confirmed","preparing","ready"]) await result("select update_cafe_order_status($1,12,$2) result",[mixed.id,state]);
  await result("select update_cafe_order_payment_cash($1,11,'paid',null,210000,0) result",[mixed.id]);
  await result("select update_cafe_order_status($1,11,'completed') result",[mixed.id]);
  const sales=(await dashboard()).sales;
  assert.equal(sales.knownCost-priorSales.knownCost,20000);
  assert.equal(sales.grossLineRevenue-priorSales.grossLineRevenue,210000);
  assert.equal(sales.unpricedPortions,priorSales.unpricedPortions);
  assert.equal((await balance(plov)).quantity,49.5);
  await post({kind:"count",lines:[row(plov,49.25,"portion",{expected:49.5})]});
  assert.equal((await balance(plov)).quantity,49.25);
  assert.equal((await dashboard()).receipts.find(r=>r.id===receipt.purchaseId).date,day);
  assert.equal((await dashboard(12)).receipts.length,0);
  const oldDay="2025-01-05";
  await post({...purchase,date:oldDay,lines:[row(rice,1,"kg",{unitCost:26000})]});
  assert.ok((await dashboard()).receipts.every(d=>d.date!==oldDay));
  const archive=await result("select cafe_owner_dashboard($1,$2,7,$3::date) result",[10,cafe,oldDay]);
  assert.deepEqual(archive.receipts.map(d=>d.date),[oldDay]);

  await post({kind:"item",name:"Самса складская",itemType:"finished_good",unit:"pcs"});
  const samsa=(await dashboard()).stock.find(item=>item.name_ru==="Самса складская").id;
  const recipe={kind:"recipe",lines:[row(samsa,100,"pcs")],inputs:[row(rice,10,"kg")]};
  const {recipeId}=await post(recipe);
  assert.equal((await dashboard()).standards.find(r=>r.output_id===samsa).yield,100);
  const production={kind:"production",inputArea:"main",usageBasis:"actual",date:day,plannedQuantity:100,
    standardId:recipeId,lines:[row(samsa,90,"pcs")],inputs:[row(rice,10000,"g")]};
  const before=(await balance(rice)).quantity;
  const productionKey=randomUUID();
  const produced=await post(production,productionKey);
  assert.deepEqual(await post(production,productionKey),produced);
  assert.equal((await balance(rice)).quantity,before-10);
  assert.equal((await balance(samsa)).quantity,90);
  assert.equal(produced.standard.rows[0].quantity,10);
  assert.equal(produced.plannedYield,100);
  assert.equal(produced.openingBalance,0);
  assert.equal(produced.closingBalance,90);
  await assert.rejects(post({...production,inputs:[row(rice,100,"kg")]}),/Недостаточно/);
  await assert.rejects(post({...production,inputs:[]}),/Укажите расход/);
  await post({...recipe,inputs:[row(rice,9,"kg")]});
  await assert.rejects(post(production),/Техкарта изменилась/);
  const historical=(await dashboard()).batches.find(b=>b.id===productionKey);
  assert.equal(historical.date,day);
  assert.equal(historical.result.standard.rows[0].quantity,10);
  const kitchen=(await dashboard(12)).batches.find(b=>b.id===productionKey);
  assert.equal(kitchen.result.rows[0].cost,undefined);
  assert.equal(kitchen.result.total,undefined);
  assert.equal((await balance(samsa)).quantity,90);
  await db.exec(`
    create schema vault;
    create table vault.decrypted_secrets(id uuid default gen_random_uuid(), name text, decrypted_secret text,
      updated_at timestamptz default now());
    create schema net;
    create table net.requests(id bigint generated always as identity, url text, body jsonb, headers jsonb);
    create table net._http_response(id bigint,status_code integer,content text,timed_out boolean,error_msg text);
    create function net.http_post(url text,body jsonb,headers jsonb,timeout_milliseconds integer) returns bigint
    language sql as $$insert into net.requests(url,body,headers) values($1,$2,$3) returning id$$;
    create type umma_private.http_request as (method text, uri text, headers text[],content_type text,content text);
    create type umma_private.http_response as (status int,content text);
    create function umma_private.http(umma_private.http_request) returns umma_private.http_response
    language sql as $$select row(200,'{"access_token":"refreshed","refresh_token":"next"}')::umma_private.http_response$$;
    create function umma_private.http_header(text,text) returns text language sql as $$select $1||': '||$2$$;
    create function umma_private.urlencode(jsonb) returns text language sql as $$select $1::text$$;
    create function vault.create_secret(text,text) returns uuid language sql as
      $$insert into vault.decrypted_secrets(name,decrypted_secret) values($2,$1) returning id$$;
    create function vault.update_secret(uuid,text) returns void language sql as
      $$update vault.decrypted_secrets set decrypted_secret=$2,updated_at=now() where id=$1$$;
  `);
  const newMigration=readFileSync("supabase/migrations/20261202101240_cafe_supplier_restock.sql","utf8");
  await db.exec(newMigration.replace("create extension if not exists http with schema umma_private;",""));
  const saveSupplier=(payload,actor=10)=>result("select cafe_owner_supplier_save($1,$2,$3::jsonb) result",[actor,cafe,JSON.stringify(payload)]);
  const listSuppliers=(actor=10)=>result("select cafe_owner_suppliers($1,$2) result",[actor,cafe]);
  const tick=()=>q("select umma_private.cafe_supplier_restock_tick()");
  const [supplier]=(await saveSupplier({kind:"contact",name:"QA Basmat",zaloPhone:"0901234567",auto:true})).suppliers;
  assert.equal(supplier.zaloPhone,"84901234567");
  assert.equal((await listSuppliers(13)).canEdit,false);
  await assert.rejects(listSuppliers(12),/Недостаточно прав/);
  await assert.rejects(saveSupplier({kind:"contact",name:"QA denied"},13),/Недостаточно прав/);
  assert.equal(await result("select has_function_privilege('anon','cafe_owner_suppliers(bigint,uuid)','execute') result"),false);
  const riceStock=await balance(rice);
  const currentRice=riceStock.quantity+riceStock.kitchen;
  await saveSupplier({kind:"link",id:supplier.id,itemId:rice,minimum:currentRice,target:currentRice+8});
  await tick();
  await tick();
  let reorder=(await listSuppliers()).alerts;
  assert.equal(reorder.length,1);
  assert.equal(reorder[0].quantity,8);
  assert.equal(reorder[0].state,"waiting");
  assert.equal(Number(await result("select count(*) result from net.requests")),0);
  await q("insert into vault.decrypted_secrets(name,decrypted_secret) values ('umma_supplier_zalo_template_id','fixture'),('umma_supplier_zalo_refresh_token','fixture'),('umma_supplier_zalo_app_id','fixture'),('umma_supplier_zalo_app_secret','fixture')");
  await q("select umma_private.cafe_supplier_zalo_refresh()");
  assert.equal((await listSuppliers()).configured,true);
  await tick();
  await tick();
  const [{id:netId,body:zaloOrder,headers:zaloHeaders}]=(await q("select id,body,headers from net.requests")).rows;
  assert.equal(zaloHeaders.access_token,"refreshed");
  assert.equal(zaloOrder.phone,"84901234567");
  assert.equal(zaloOrder.template_data.quantity,"8");
  assert.equal(Number(await result("select count(*) result from net.requests")),1);
  await q("insert into net._http_response(id,status_code,content) values($1,200,$2)",[netId,JSON.stringify({error:0,data:{msg_id:"fixture"}})]);
  await tick();
  assert.equal((await listSuppliers()).alerts[0].state,"accepted");
  await post({...purchase,lines:[row(rice,10,"kg",{unitCost:25000})]});
  await tick();
  assert.ok((await listSuppliers()).alerts[0].resolved_at);
  await post({kind:"waste",area:"main",note:"QA low again",lines:[row(rice,10,"kg")]});
  await tick();
  assert.equal((await listSuppliers()).alerts.length,2);
  assert.equal(Number(await result("select count(*) result from net.requests")),2);
  await db.exec("create table umma_private.cafe_stock_pieces(piece_product_id uuid primary key)");
  await db.exec(readFileSync("supabase/proposals/cafe-erp-opening-review.sql","utf8"));
  const openingReview=(actor=10,location=cafe)=>result("select cafe_owner_opening_review($1,$2) result",[actor,location]);
  const opening=await openingReview();
  assert.ok(opening.candidateCount>0);
  const warehouseRice=opening.rows.find(r=>r.stock_item_id===rice && r.source==="warehouse");
  const currentRiceCost=await result("select average_unit_cost_vnd result from stock_balances where location_id=$1 and stock_item_id=$2",[cafe,rice]);
  assert.equal(warehouseRice.unit_cost_vnd,Number(currentRiceCost));
  assert.equal(warehouseRice.opening_status,"candidate");
  assert.ok(opening.rows.every(r=>r.location_id===cafe));
  const otherCafe=randomUUID();
  await q("insert into locations(id,name,location_type) values($1,'Second QA cafe','cafe')",[otherCafe]);
  assert.deepEqual((await openingReview(10,otherCafe)).rows,[]);
  await assert.rejects(openingReview(13),/Недостаточно прав/);
  await assert.rejects(openingReview(12),/Недостаточно прав/);
  await assert.rejects(openingReview(10,randomUUID()),/Недостаточно прав/);
  for(const role of ["anon","authenticated","service_role"]){
    assert.equal(await result("select has_function_privilege($1,'cafe_owner_opening_review(bigint,uuid)','execute') result",[role]),role==="service_role");
  }
  await db.exec("begin read only");
  assert.deepEqual((await openingReview()).rows,opening.rows);
  await db.exec("rollback");
  console.log("PASS opening stock RPC: read-only, owner role, location scope, valuation and service-only grant.");
  await db.exec(readFileSync("supabase/proposals/cafe-erp-opening-drafts.sql","utf8"));
  const loadDraft=(actor=10)=>result("select cafe_owner_opening_draft($1,$2) result",[actor,cafe]);
  const initial=await loadDraft();
  const signedEstimate={itemId:rice,source:"warehouse",status:"confirmed",cost:"26000.125",note:"QA invoice"};
  const saveDraft=(estimates,key=randomUUID(),fingerprint=initial.fingerprint,revision=0,actor=10)=>
    result("select cafe_owner_opening_draft_save($1,$2,$3,$4,$5,$6) result",[actor,cafe,key,fingerprint,revision,JSON.stringify(estimates)]);
  await assert.rejects(saveDraft([{...signedEstimate,note:""}]),/основание/);
  await assert.rejects(saveDraft([signedEstimate,signedEstimate]),/повторяется/);
  await assert.rejects(saveDraft([{...signedEstimate,itemId:randomUUID()}]),/не готова/);
  await assert.rejects(saveDraft([signedEstimate],randomUUID(),initial.fingerprint,0,13),/Недостаточно прав/);
  const draftKey=randomUUID();
  const savedDraft=await saveDraft([signedEstimate],draftKey);
  assert.equal(savedDraft.revision,1);
  assert.deepEqual(await saveDraft([signedEstimate],draftKey),savedDraft);
  await assert.rejects(saveDraft([]),/уже обновили/);
  assert.deepEqual((await loadDraft()).saved.estimates,[signedEstimate]);
  assert.deepEqual((await openingReview()).rows,opening.rows);
  const postedRow=await result(`select r result from umma_private.cafe_opening_drafts d,
    jsonb_array_elements(d.stock_snapshot->'rows') r where d.id=$1 and r->>'stock_item_id'=$2 and r->>'source'='warehouse'`,[draftKey,rice]);
  assert.equal(postedRow.draft_unit_cost_vnd,26000.125);
  assert.equal(postedRow.draft_status,"confirmed");
  await q("update stock_balances set quantity_on_hand=quantity_on_hand+1 where location_id=$1 and stock_item_id=$2",[cafe,rice]);
  await assert.rejects(saveDraft([signedEstimate],randomUUID(),initial.fingerprint,1),/Остатки изменились/);
  assert.equal((await loadDraft()).saved.revision,1);
  console.log("PASS opening draft: audit snapshot, exact valuation, no stock writes, role check, retry and stale revision.");
  console.log("PASS: owner receipt, duplicate invoice, roles, transfer, count, combo sale costing, write-off, measured norms and approved recipe.");
}catch(error){
  console.error(error.message);
  if(error.where) console.error(error.where);
  if(error.internalQuery) console.error(error.internalQuery);
  process.exitCode=1;
}finally{await db.close();}
