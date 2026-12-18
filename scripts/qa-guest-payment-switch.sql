-- Run on a disposable test database after installing cafe-guest-payment-switch.sql.
BEGIN;
DO $test$
BEGIN
 IF has_function_privilege('anon','public.cafe_guest_switch_payment(uuid,uuid,text,text,numeric,timestamptz)','EXECUTE')
 OR has_function_privilege('authenticated','public.cafe_guest_switch_payment(uuid,uuid,text,text,numeric,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'Public payment switch RPC exposed'; END IF;
 IF NOT has_function_privilege('service_role','public.cafe_guest_switch_payment(uuid,uuid,text,text,numeric,timestamptz)','EXECUTE')
 THEN RAISE EXCEPTION 'Service role cannot switch'; END IF;
END $test$;
SELECT set_config('request.jwt.claim.role','service_role',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $test$
DECLARE k uuid:=gen_random_uuid(); oid uuid; before_ public.cafe_orders%rowtype; after_ public.cafe_orders%rowtype; rejected boolean;
BEGIN
 oid:=(public.submit_cafe_guest_order_v3(k,repeat('9',64),'e22788bd-4734-4b3a-911e-ba103d52617a','[{"productId":"def936dc-6c57-4b06-ac32-cdf6a736c238","quantity":1}]','QA switch','','qa-switch','3','qr')#>>'{order,id}')::uuid;
 SELECT * INTO before_ FROM public.cafe_orders WHERE id=oid;
 rejected:=false;
 BEGIN PERFORM public.cafe_guest_switch_payment(oid,gen_random_uuid(),'cash','qr',NULL,NULL); EXCEPTION WHEN others THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Wrong receipt key allowed'; END IF;
 PERFORM public.cafe_guest_switch_payment(oid,k,'cash','qr',NULL,NULL);
 SELECT * INTO after_ FROM public.cafe_orders WHERE id=oid;
 IF after_.payment_method<>'cash' OR after_.payment_status<>'pending' OR after_.order_number<>before_.order_number OR after_.total_vnd<>before_.total_vnd OR after_.stock_reserved_until IS DISTINCT FROM before_.stock_reserved_until
 THEN RAISE EXCEPTION 'Switch mutated order or failed'; END IF;
 PERFORM public.cafe_guest_switch_payment(oid,k,'qr','cash',NULL,NULL);
 INSERT INTO public.cafe_transfer_proofs(order_id,customer_telegram_id,bank_country,file_path) VALUES(oid,NULL,'VN',oid::text||'/qa.jpg');
 rejected:=false;
 BEGIN PERFORM public.cafe_guest_switch_payment(oid,k,'cash','qr',NULL,NULL); EXCEPTION WHEN others THEN rejected:=true; END;
 IF NOT rejected THEN RAISE EXCEPTION 'Attached receipt did not block switching'; END IF;
END $test$;
-- Delivery transitions must also be tested against an actual fixture with a confirmed Grab quote:
-- QR -> cash sets on_delivery / not requires_prepayment / no booking;
-- cash -> QR sets now / requires_prepayment / awaiting;
-- quote without Grab service, already booked, accepted or paid: reject.
ROLLBACK;
