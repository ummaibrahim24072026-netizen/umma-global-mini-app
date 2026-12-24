import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
const db=new PGlite();
try{
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema umma_private;
 create table public.telegram_users(telegram_id bigint primary key,role text,is_active boolean);
 create table public.locations(id uuid primary key,name text,location_type text,is_active boolean);
 create table public.market_warehouses(id uuid primary key,location_id uuid,name text,is_active boolean,sales_enabled boolean);
 create table public.cafe_orders(id uuid primary key,location_id uuid,source_module text,created_at timestamptz,status text,total_vnd int,payment_timing text);
 create table public.market_orders(order_id uuid primary key,warehouse_id uuid);
 create table public.cafe_payment_receipts(id uuid primary key,order_id uuid,location_id uuid,amount_vnd int,receipt_status text,collected_at timestamptz,payment_method text);
 create table umma_private.cafe_counter_foreign_payments(order_id uuid,currency text,transaction_ref text);
 create table public.cafe_order_refunds(order_id uuid,location_id uuid,amount_vnd int,refunded_at timestamptz);
 create table public.market_refunds(order_id uuid,amount_vnd int,created_at timestamptz);
 create table public.cafe_financial_entries(id uuid primary key,location_id uuid,amount_vnd int,transaction_type text,source_type text,transaction_at timestamptz);
 create table public.cafe_counter_issues(kind text,paid_at timestamptz,payment_amount_vnd int);
 create table public.b2b_payments(status text,received_at timestamptz,amount_vnd int);
 insert into telegram_users values (1,'super_admin',true),(2,'employee',true),(3,'super_admin',false);
 insert into locations values ('00000000-0000-4000-8000-000000000001','Cafe 1','cafe',true),('00000000-0000-4000-8000-000000000002','Cafe 2','cafe',true),('00000000-0000-4000-8000-000000000003','Storage','warehouse',true),('00000000-0000-4000-8000-000000000004','Archive','cafe',false);
 insert into market_warehouses values ('00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000001','Market 1',true,true),('00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000003','Market 2',true,false);
 insert into cafe_orders values
 ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','cafe','2026-12-24 00:00+07','completed',300000,'now'),
 ('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000002','cafe','2026-12-24 10:00+07','completed',200000,'on_delivery'),
 ('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000001','market','2026-12-24 11:00+07','completed',400000,'now'),
 ('00000000-0000-4000-8000-000000000024','00000000-0000-4000-8000-000000000001','cafe','2026-12-24 12:00+07','cancelled',900000,'now'),
 ('00000000-0000-4000-8000-000000000025','00000000-0000-4000-8000-000000000004','cafe','2026-12-24 15:00+07','completed',100000,'now'),
 ('00000000-0000-4000-8000-000000000026','00000000-0000-4000-8000-000000000002','cafe','2026-12-23 23:59+07','completed',7000,'now'),
 ('00000000-0000-4000-8000-000000000027','00000000-0000-4000-8000-000000000001','foreign','2026-12-24 13:00+07','completed',5000,'now');
 insert into market_orders values ('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000011');
 insert into cafe_payment_receipts
 select gen_random_uuid(),o.id,o.location_id,o.total_vnd,'confirmed',o.created_at,case when o.payment_timing='on_delivery' then 'cash' when o.source_module='market' then 'bank_transfer' else 'qr' end
 from cafe_orders o where o.status='completed';
 insert into cafe_order_refunds values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001',20000,'2026-12-24 11:00+07');
 insert into market_refunds values ('00000000-0000-4000-8000-000000000023',10000,'2026-12-24 12:00+07');
 insert into cafe_financial_entries values (gen_random_uuid(),'00000000-0000-4000-8000-000000000001',50000,'expense','purchase_payment','2026-12-24 12:00+07'),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000003',40000,'expense','operating_expense','2026-12-24 12:00+07'),
 (gen_random_uuid(),'00000000-0000-4000-8000-000000000001',20000,'expense','refund','2026-12-24 12:00+07');
 insert into cafe_counter_issues values ('credit','2026-12-24 12:00+07',12345);
 insert into b2b_payments values ('verified','2026-12-24 12:00+07',67890);
 `);
 await db.exec(readFileSync('supabase/proposals/company-finance.sql','utf8'));
 const result=async actor=>(await db.query("select public.umma_company_finance_summary($1,'2026-12-24','2026-12-24') report",[actor])).rows[0].report;
 await assert.rejects(result(2),/COMPANY_FINANCE_ACCESS/);
 await assert.rejects(result(3),/COMPANY_FINANCE_ACCESS/);
 await assert.rejects(db.query("select public.umma_company_finance_summary(1,'2026-11-01','2026-12-24')"),/COMPANY_FINANCE_PERIOD/);
 await db.exec('set role anon');await assert.rejects(result(1),/permission denied/);await db.exec('reset role');
 await db.exec('set role authenticated');await assert.rejects(result(1),/permission denied/);await db.exec('reset role');
 await db.exec('set role service_role');const r=await result(1);await db.exec('reset role');
 assert.equal(r.units.length,5);
 assert.equal(r.units.reduce((n,u)=>n+u.gross,0),1000000);
 assert.equal(r.units.reduce((n,u)=>n+u.refunded,0),30000);
 const first=r.units.find(u=>u.name==='Cafe 1'),second=r.units.find(u=>u.name==='Cafe 2'),market=r.units.find(u=>u.name==='Market 1');
 assert.equal(first.gross,300000);assert.equal(first.orders,2);assert.equal(first.order_value,300000);assert.equal(first.qr,300000);
 assert.equal(second.gross,200000);assert.equal(second.courier,200000);assert.equal(second.orders,1);
 assert.equal(market.gross,400000);assert.equal(market.transfer,400000);
 assert.equal(r.units.find(u=>u.name==='Market 2').sales_enabled,false);
 assert.equal(r.units.find(u=>u.name==='Archive').active,false);
 assert.equal(r.expenses.reduce((n,e)=>n+e.purchases+e.operating+e.other,0),90000);
 assert.equal(r.unallocatedReceipts,5000);assert.equal(r.creditReceipts,12345);assert.equal(r.unallocatedWholesale,67890);
 console.log('PASS company finance: per-location/market separation, no duplicate shared till, local midnight, refunds/expense separation, historical archive, unallocated credits/B2B, owner-only execution.');
}finally{await db.close();}
