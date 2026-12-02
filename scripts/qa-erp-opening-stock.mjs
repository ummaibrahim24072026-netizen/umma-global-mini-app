import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";

const sql = readFileSync(new URL("../supabase/audit/cafe-erp-opening-stock.sql", import.meta.url), "utf8");
const db = new PGlite();
try {
  await db.exec(`
    create schema umma_private;
    create table locations(id int, is_active boolean, location_type text);
    create table products(id int, name_ru text, is_active boolean, product_type text);
    create table stock_items(id int, linked_product_id int, name_ru text, item_type text,
                             base_unit text, is_active boolean, sku text);
    create table stock_balances(location_id int, stock_item_id int, quantity_on_hand numeric,
                                quantity_reserved numeric, average_unit_cost_vnd numeric);
    create table inventory(location_id int, product_id int, quantity numeric,
                           reserved_quantity numeric, ready_stock_confirmed boolean);
    create table market_product_variants(stock_item_id int);
    create table umma_private.owner_kitchen(location_id int, item_id int, quantity numeric, unit_cost numeric);
    create table umma_private.owner_ready_cost(id int, location_id int, product_id int, event_type text, unit_cost numeric);
    create table umma_private.cafe_stock_pieces(piece_product_id int);

    insert into locations values (1,true,'cafe'), (2,true,'market'), (3,true,'cafe');
    insert into products values (1,'Манты, порция',true,'cafe'), (2,'Мант, штука',true,'cafe'),
      (3,'Яичница',true,'cafe'), (4,'Шурпа',true,'cafe');
    insert into stock_items values
      (1,1,'Манты','finished_good','portion',true,null),
      (2,null,'Лук','raw_material','kg',true,null),
      (3,null,'Фарш','semi_finished','kg',true,null),
      (4,null,'Market stock','raw_material','kg',true,null),
      (5,null,'Test stock','raw_material','kg',true,'TMP-ING-1'),
      (6,null,'Old stock','raw_material','kg',false,null);
    insert into market_product_variants values (4);
    insert into umma_private.cafe_stock_pieces values (2);
    insert into stock_balances values
      (1,1,9,0,50), (1,2,10,1,0), (1,4,100,0,92), (1,5,100,0,92),
      (1,6,4,0,10), (2,2,90,0,100), (3,2,5,0,10);
    insert into umma_private.owner_kitchen values (1,3,2.5,200);
    insert into inventory values (1,1,2.25,0.5,true), (1,2,9,2,true),
      (1,3,10,0,false), (1,4,1,0,true), (3,1,5,6,true);
    insert into umma_private.owner_ready_cost values
      (1,1,1,'valuation',100), (2,1,1,'valuation',180), (3,1,1,'sale',999);
  `);
  await db.exec("begin read only");
  const {rows} = await db.query(sql);
  await db.exec("rollback");

  assert.equal(rows.length, 9);
  const find = (location, source, item, product = null) => rows.find(row =>
    row.location_id === location && row.source === source &&
    row.stock_item_id === item && row.product_id === product
  );
  const manti = find(1, "ready_menu", 1, 1);
  assert.equal(manti.opening_status, "candidate");
  assert.equal(Number(manti.available), 1.75);
  assert.equal(Number(manti.recorded_value_vnd), 405);
  assert.equal(find(1, "warehouse", 1, 1).opening_status, "linked_accounting_balance");
  assert.equal(find(1, "warehouse", 1, 1).recorded_value_vnd, null);
  assert.ok(!rows.some(row => row.product_id === 2 || row.location_id === 2 ||
    [4, 5].includes(row.stock_item_id)));
  assert.equal(find(1, "warehouse", 2).valuation_status, "unvalued");
  assert.equal(find(1, "warehouse", 2).recorded_value_vnd, null);
  assert.equal(Number(find(1, "kitchen", 3).recorded_value_vnd), 500);
  assert.equal(find(1, "ready_menu", null, 3).quantity, null);
  assert.equal(find(1, "ready_menu", null, 3).opening_status, "quantity_unconfirmed");
  assert.equal(find(1, "ready_menu", null, 4).opening_status, "stock_item_missing");
  assert.equal(find(1, "warehouse", 6).opening_status, "inactive_item");
  assert.equal(find(3, "ready_menu", 1, 1).opening_status, "invalid_balance");
  assert.equal(Number(find(3, "warehouse", 2).recorded_value_vnd), 50);
  console.log("PASS ERP opening stock preview: read-only, branch scope, ready variants, reservations, conflicting balances and unknown cost");
} finally {
  await db.close();
}
