import {PGlite} from '@electric-sql/pglite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {parseVcb} from '../supabase/functions/umma-pay/parser.mjs';
const acct='1212121212';
const good='VCB Digibank\nTK 1212121212 +120,000 VND luc 10:00. So du 500,000 VND. ND: UMMA 123';
assert.deepEqual(parseVcb(good,acct),{amount:120000,orderNumber:'123'});
for(const text of [good.replace('UMMA 123',''),good.replace('+','-'),good.replace(acct,'1234567890'),good.replace('UMMA 123','UMMA 123 UMMA 124'),good.replace('+120,000 VND','120,000 VND'),good.replace(acct,'***9069'),good+' TK 1234567890',good.replace('UMMA 123','UMMA 1234abc')])assert.equal(parseVcb(text,acct),null,text);
const bankFormat='Thông báo VCB\nSố dư TK VCB 1212121212 +10,000 VND lúc 16-10-2026 14:32:28. Số dư 123,456 VND. Ref UMMA 76#SP#synthetic-reference';
assert.deepEqual(parseVcb(bankFormat,acct),{amount:10000,orderNumber:'76'});
assert.equal(parseVcb(bankFormat.replace(acct,'9999999999'),acct),null);
assert.equal(parseVcb(bankFormat.replace('+10,000','-10,000'),acct),null);
assert.equal(parseVcb(bankFormat.replace(acct,'***1212'),acct),null);
const db=new PGlite();
try{
 await db.exec(readFileSync('tests/fixtures/supabase-public-schema.sql','utf8'));
 await db.exec('create role anon;create role authenticated;create role service_role bypassrls;');
 await db.exec(readFileSync('supabase/proposals/cafe-courier-workflow.sql','utf8'));
 await db.exec(readFileSync('supabase/proposals/cafe-notifications.sql','utf8'));
 await db.exec(readFileSync('supabase/proposals/umma-pay.sql','utf8'));
 await db.exec(readFileSync('supabase/proposals/umma-pay-reparse.sql','utf8'));
 await db.exec(`
   create table umma_private.public_guest_requests(order_id uuid);
   grant usage on schema umma_private to service_role;
 `);
 await db.exec(readFileSync('supabase/migrations/20261121063918_cafe_guest_transfer_receipts.sql','utf8'));
 await db.exec(`
   alter table cafe_orders
     add column source_module text default 'cafe',
     add column payment_timing text default 'now',
     add column requires_prepayment boolean default false,
     add column preorder_waiting boolean default false;
 `);
 await db.exec(readFileSync('supabase/migrations/20261213124500_umma_pay_close_table_bill.sql','utf8'));
 await db.exec("insert into locations(name,location_type) values('QA','cafe'); insert into telegram_users(telegram_id,role) values(99,'user');");
 const loc=(await db.query('select id from locations')).rows[0].id;
 const device=(await db.query("insert into umma_private.pay_devices(location_id,account,activation_hash,activation_expires) values($1,$2,'code',now()+interval '1 hour') returning id",[loc,acct])).rows[0].id;
 const pair=()=>db.query("select umma_pay_pair('code','token') r");await pair();await pair();await assert.rejects(db.query("select umma_pay_pair('code','other')"),/Invalid/);
 async function order(number,total=120000){return(await db.query("insert into cafe_orders(location_id,customer_telegram_id,order_number,order_type,payment_method,total_vnd,subtotal_vnd) overriding system value values($1,99,$2,'pickup','qr',$3,$3) returning id",[loc,number,total])).rows[0].id;}
 async function ingest(key,number=123,amount=120000,text=key,stamp=new Date().toISOString(),token='token'){return(await db.query('select umma_pay_ingest($1,$2,$3,$4,$5,$6,$7) r',[token,key,text,text,stamp,amount,number])).rows[0].r;}
 const recovered=await order(76,10000);
 assert.equal((await ingest('reparse',null,null,bankFormat)).reason,'unrecognized_notification');
 assert.equal((await ingest('reparse',76,10000,'changed text')).duplicate,true);
 const recognized=parseVcb(bankFormat,acct);
 // Preserve the original Android post timestamp on retry.
 const saved=(await db.query("select posted_at from umma_private.pay_events where event_key='reparse'")).rows[0].posted_at.toISOString();
 assert.equal((await ingest('reparse',recognized.orderNumber,recognized.amount,bankFormat,saved)).state,'confirmed');
 assert.equal((await ingest('reparse',76,10000,bankFormat,saved)).duplicate,true);
 assert.equal(Number((await db.query('select count(*) n from cafe_payment_receipts where order_id=$1',[recovered])).rows[0].n),1);
 const id=await order(123);assert.equal((await ingest('ok')).state,'confirmed');
 assert.equal((await ingest('ok')).duplicate,true);
 assert.equal((await ingest('new-key',123,120000,'ok')).duplicate,true);
 assert.equal((await ingest('different-text')).reason,'order_not_pending');
 assert.equal(Number((await db.query('select count(*) n from cafe_payment_receipts where order_id=$1',[id])).rows[0].n),1);
 assert.equal((await db.query('select payment_status from cafe_orders where id=$1',[id])).rows[0].payment_status,'paid');
 assert.equal(Number((await db.query("select count(*) n from umma_private.cafe_notifications where order_id=$1 and kind='payment' and recipient=99",[id])).rows[0].n),1);
 const mismatchId=await order(124);assert.equal((await ingest('wrong-amount',124,100)).reason,'amount_mismatch');
 assert.equal((await ingest('overpaid',124,130000)).reason,'amount_mismatch');
 assert.equal((await ingest('missing-ref',null,120000)).reason,'unrecognized_notification');
 assert.equal((await db.query('select payment_status from cafe_orders where id=$1',[mismatchId])).rows[0].payment_status,'pending');
 assert.equal(Number((await db.query('select count(*) n from cafe_payment_receipts where order_id=$1',[mismatchId])).rows[0].n),0,'underpayment, overpayment and amount-only transfer cannot confirm payment');
 assert.equal((await ingest('unknown',null,null)).reason,'unrecognized_notification');
 assert.equal((await ingest('missing',999)).reason,'order_not_found');
 assert.equal((await ingest('old',124,120000,'old','2020-01-01T00:00:00Z')).reason,'notification_outside_window');
 await db.query("update cafe_orders set status='cancelled' where order_number=124");assert.equal((await ingest('cancelled',124)).reason,'order_closed');
 await assert.rejects(ingest('bad',123,120000,'bad',new Date().toISOString(),'bad'),/unauthorized/);
 const guestOrder=await order(125);
 await db.query("insert into umma_private.public_guest_requests values($1)",[guestOrder]);
 const bankEvent=await ingest('guest-qr',125);
 assert.deepEqual(bankEvent,{ok:true,state:'review',reason:'guest_receipt_review'});
 assert.equal((await db.query("select order_id from umma_private.pay_events where event_key='guest-qr'")).rows[0].order_id,guestOrder);
 const proofStatus=async id=>(await db.query("select * from cafe_counter_proof_status(array[$1::uuid])",[id])).rows[0];
 assert.deepEqual(await proofStatus(guestOrder),{order_id:guestOrder,requires_guest_proof:true,has_pending_proof:false});
 assert.equal((await proofStatus(id)).requires_guest_proof,false);
 const confirmGuest=()=>db.query("update cafe_orders set payment_status='paid', paid_by_telegram_id=99 where id=$1",[guestOrder]);
 await assert.rejects(confirmGuest(),/GUEST_PAYMENT_PROOF_REQUIRED/);
 await db.query("insert into cafe_transfer_proofs(order_id,customer_telegram_id,bank_country,file_path) values($1,99,'VN','qa-test.png')",[guestOrder]);
 assert.equal((await ingest('guest-qr',125)).state,'review');
 assert.equal((await proofStatus(guestOrder)).has_pending_proof,true);
 await confirmGuest();
 assert.deepEqual((await db.query('select review_status, reviewed_by_telegram_id from cafe_transfer_proofs where order_id=$1',[guestOrder])).rows[0],
  {review_status:'confirmed',reviewed_by_telegram_id:99});
 await db.query("insert into telegram_users(telegram_id,role) values(100,'super_admin')");
 async function tableBill(number,status,timing){
  return (await db.query(`insert into cafe_orders
   (location_id,order_number,order_type,payment_method,total_vnd,subtotal_vnd,customer_name,created_via,created_by_telegram_id,status,payment_timing)
   overriding system value values($1,$2,'dine_in','qr',120000,120000,$5,'staff',100,$3,$4)
   returning id`,[loc,number,status,timing,'Стол №'+(number-125)])).rows[0].id;
 }
 const readyBill=await tableBill(126,'ready','later');
 const advanceBill=await tableBill(127,'ready','now');
 const cookingBill=await tableBill(128,'preparing','later');
 assert.equal((await ingest('table-wrong-amount',126,130000)).reason,'amount_mismatch');
 for(const number of [126,127,128])assert.equal((await ingest('table-'+number,number)).state,'confirmed');
 assert.equal((await ingest('table-126',126)).duplicate,true);
 const billState=async id=>(await db.query('select status,payment_status from cafe_orders where id=$1',[id])).rows[0];
 assert.deepEqual(await billState(readyBill),{status:'completed',payment_status:'paid'});
 assert.deepEqual(await billState(advanceBill),{status:'ready',payment_status:'paid'});
 assert.deepEqual(await billState(cookingBill),{status:'preparing',payment_status:'paid'});
 assert.equal(Number((await db.query("select count(*) n from cafe_order_events where order_id=$1 and to_status='completed'",[readyBill])).rows[0].n),1);
 assert.equal(Number((await db.query('select count(*) n from cafe_payment_receipts where order_id=$1',[readyBill])).rows[0].n),1);
 await db.query('update umma_private.pay_devices set enabled=false where id=$1',[device]);await assert.rejects(ingest('disabled'),/unauthorized/);
 for(const role of ['anon','authenticated'])assert.equal((await db.query("select has_function_privilege($1,'public.umma_pay_ingest(text,text,text,text,timestamptz,integer,bigint)','execute') v",[role])).rows[0].v,false);
 console.log('PASS UMMA Pay: strict parser, pairing replay, revoked devices, exact matching, duplicate events, single receipt, private notification, amount/time/cancelled checks, restricted RPCs');
}finally{await db.close();}
