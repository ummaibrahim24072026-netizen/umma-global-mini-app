BEGIN;
-- Guest receipt capability, row-level serialization, no cart/order recreation.
CREATE FUNCTION public.cafe_guest_switch_payment(p_order_id uuid,p_request_key uuid,p_method text,p_expected text,p_rate numeric,p_quoted_at timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $function$
DECLARE
 o public.cafe_orders%rowtype;
 account_ umma_private.cafe_counter_recipients%rowtype;
 current_ text;
 amount_ numeric;
 currency_ text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Access denied'; END IF;
 IF NOT EXISTS(SELECT 1 FROM umma_private.public_guest_requests WHERE request_key=p_request_key AND order_id=p_order_id)
 THEN RAISE EXCEPTION 'PAYMENT_SWITCH_ACCESS'; END IF;
 SELECT * INTO o FROM public.cafe_orders WHERE id=p_order_id FOR UPDATE;
 IF NOT FOUND OR o.source_module<>'cafe' OR o.created_via<>'customer' OR o.customer_telegram_id IS NOT NULL
  OR o.status<>'pending' OR o.payment_status<>'pending' OR o.special_request_scheduled_at IS NOT NULL
  OR (o.payment_timing<>'now' AND NOT umma_private.cafe_is_grab_cod(o)) OR o.grab_delivery IS NOT NULL OR o.green_sm_booking_id IS NOT NULL
  OR o.green_sm_tracking_url IS NOT NULL OR coalesce(o.green_sm_stage,'awaiting')<>'awaiting'
  OR o.courier_telegram_id IS NOT NULL OR o.order_type NOT IN ('pickup','dine_in','delivery')
  OR (o.stock_reserved_until IS NOT NULL AND o.stock_reserved_until<=now())
 THEN RAISE EXCEPTION 'PAYMENT_SWITCH_CLOSED'; END IF;
 IF p_method IS NULL OR p_method NOT IN ('cash','qr','usd','eur','sber','kaspi','usdt')
  OR (o.order_type='delivery' AND p_method NOT IN ('qr','sber','kaspi','cash'))
 THEN RAISE EXCEPTION 'PAYMENT_METHOD_UNAVAILABLE'; END IF;
 IF EXISTS(SELECT 1 FROM public.cafe_transfer_proofs WHERE order_id=o.id)
  OR EXISTS(SELECT 1 FROM public.cafe_payment_receipts WHERE order_id=o.id)
  OR EXISTS(SELECT 1 FROM umma_private.cafe_counter_foreign_payments WHERE order_id=o.id AND transaction_ref IS NOT NULL)
 THEN RAISE EXCEPTION 'PAYMENT_SWITCH_PROOF'; END IF;
 current_:=coalesce(
  (SELECT lower(currency) FROM umma_private.cafe_guest_cash_quotes WHERE order_id=o.id),
  (SELECT channel FROM umma_private.cafe_counter_foreign_payments WHERE order_id=o.id),
  CASE WHEN o.payment_method='bank_transfer' AND o.rub_payment_kopecks IS NOT NULL THEN 'sber' ELSE o.payment_method END);
 IF current_=p_method THEN RETURN jsonb_build_object('ok',true); END IF;
 IF current_ IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PAYMENT_SWITCH_CHANGED'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.locations WHERE id=o.location_id AND is_active AND location_type='cafe')
 THEN RAISE EXCEPTION 'PAYMENT_METHOD_UNAVAILABLE'; END IF;
 IF o.order_type='delivery' AND (p_method='cash' OR umma_private.cafe_is_grab_cod(o)) THEN
  IF o.dispatch_mode<>'manual' OR NOT public.cafe_grab_cod_available(o.location_id)
   OR NOT EXISTS(SELECT 1 FROM umma_private.cafe_green_quote_requests WHERE used_order_id=o.id AND location_id=o.location_id AND grab_service_id IS NOT NULL)
   OR EXISTS(SELECT 1 FROM umma_private.cafe_grab_jobs WHERE order_id=o.id)
  THEN RAISE EXCEPTION 'PAYMENT_METHOD_UNAVAILABLE'; END IF;
 END IF;
 IF p_method='sber' THEN
  IF NOT coalesce((public.cafe_guest_payment_rates(o.location_id)->>'sber')::boolean,false)
  THEN RAISE EXCEPTION 'PAYMENT_METHOD_UNAVAILABLE'; END IF;
  IF p_rate IS NULL OR p_rate NOT BETWEEN 10 AND 10000 OR p_quoted_at IS NULL
   OR p_quoted_at NOT BETWEEN now()-interval '72 hours' AND now()+interval '1 minute'
  THEN RAISE EXCEPTION 'PAYMENT_RATE_UNAVAILABLE'; END IF;
  amount_:=round(o.total_vnd*100::numeric/p_rate);
 ELSIF p_method IN ('usd','eur') THEN
  IF p_rate IS NULL OR p_rate NOT BETWEEN 1000 AND 100000 OR p_quoted_at IS NULL
   OR p_quoted_at NOT BETWEEN now()-interval '24 hours' AND now()+interval '1 minute'
  THEN RAISE EXCEPTION 'PAYMENT_RATE_UNAVAILABLE'; END IF;
 ELSIF p_method IN ('kaspi','usdt') THEN
  SELECT * INTO account_ FROM umma_private.cafe_counter_recipients WHERE location_id=o.location_id AND channel=p_method;
  IF NOT FOUND THEN RAISE EXCEPTION 'PAYMENT_METHOD_UNAVAILABLE'; END IF;
  IF p_method='kaspi' AND (p_rate IS NULL OR p_rate NOT BETWEEN 1 AND 1000 OR p_quoted_at IS NULL
   OR p_quoted_at NOT BETWEEN now()-interval '72 hours' AND now()+interval '1 minute')
  THEN RAISE EXCEPTION 'PAYMENT_RATE_UNAVAILABLE'; END IF;
  currency_:=CASE WHEN p_method='kaspi' THEN 'KZT' ELSE 'USDT' END;
  amount_:=CASE WHEN p_method='kaspi' THEN round(o.total_vnd/p_rate,2) ELSE round(o.total_vnd/nullif(account_.vnd_per_unit,0),6) END;
 END IF;
 IF p_method IN ('sber','kaspi','usdt') AND (amount_ IS NULL OR amount_<=0) THEN RAISE EXCEPTION 'PAYMENT_RATE_UNAVAILABLE'; END IF;
 DELETE FROM umma_private.cafe_guest_cash_quotes WHERE order_id=o.id;
 DELETE FROM umma_private.cafe_counter_foreign_payments WHERE order_id=o.id;
 PERFORM set_config('umma.guest_payment_switch_order',o.id::text,true);
 UPDATE public.cafe_orders SET payment_method=CASE WHEN p_method IN ('cash','usd','eur') THEN 'cash' WHEN p_method='qr' THEN 'qr' ELSE 'bank_transfer' END,
 rub_payment_kopecks=CASE WHEN p_method='sber' THEN amount_::integer END,
 rub_vnd_per_rub=CASE WHEN p_method='sber' THEN p_rate END,
 rub_rate_at=CASE WHEN p_method='sber' THEN p_quoted_at END,
 payment_timing=CASE WHEN o.order_type='delivery' AND p_method='cash' THEN 'on_delivery' ELSE 'now' END,
 requires_prepayment=CASE WHEN o.order_type='delivery' THEN p_method<>'cash' ELSE o.requires_prepayment END,
 green_sm_stage=CASE WHEN o.order_type='delivery' THEN CASE WHEN p_method='cash' THEN NULL ELSE 'awaiting' END ELSE o.green_sm_stage END,
 requested_cash_vnd=CASE WHEN o.order_type='delivery' THEN NULL ELSE o.requested_cash_vnd END, updated_at=now()
 WHERE id=o.id;
 PERFORM set_config('umma.guest_payment_switch_order','',true);
 IF p_method IN ('usd','eur') THEN
  INSERT INTO umma_private.cafe_guest_cash_quotes(order_id,currency,rate,quoted_at) VALUES(o.id,upper(p_method),p_rate,p_quoted_at);
 ELSIF p_method IN ('kaspi','usdt') THEN
  INSERT INTO umma_private.cafe_counter_foreign_payments(order_id,channel,currency,amount,bank,recipient,account,network)
  VALUES(o.id,p_method,currency_,amount_,CASE WHEN p_method='kaspi' THEN 'Kaspi' ELSE 'USDT' END,account_.recipient,account_.account,account_.network);
 END IF;
 RETURN jsonb_build_object('ok',true);
END $function$;
REVOKE ALL ON FUNCTION public.cafe_guest_switch_payment(uuid,uuid,text,text,numeric,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_guest_switch_payment(uuid,uuid,text,text,numeric,timestamptz) TO service_role;
-- The existing prepayment guard is intentionally immutable for all ordinary updates.
-- Allow a narrowly scoped, service-role-only transition for the validated pending guest delivery.
DO $migration$
DECLARE definition text; anchor text:=' -- The requirement belongs to the order and cannot be cleared by changing its type.';
BEGIN
 definition:=pg_get_functiondef('public.cafe_self_service_guard()'::regprocedure);
 IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'Self service guard changed'; END IF;
 EXECUTE replace(definition,anchor,$body$ IF auth.role()='service_role'
   AND current_setting('umma.guest_payment_switch_order',true)=OLD.id::text
   AND OLD.source_module='cafe' AND OLD.created_via='customer' AND OLD.customer_telegram_id IS NULL
   AND OLD.order_type='delivery' AND NEW.order_type=OLD.order_type AND OLD.dispatch_mode='manual' AND NEW.dispatch_mode=OLD.dispatch_mode
   AND OLD.status='pending' AND NEW.status=OLD.status AND OLD.payment_status='pending' AND NEW.payment_status=OLD.payment_status
   AND OLD.grab_delivery IS NULL AND NEW.grab_delivery IS NULL AND OLD.green_sm_booking_id IS NULL
   AND OLD.courier_telegram_id IS NULL AND NEW.courier_telegram_id IS NULL
   AND ((NEW.payment_method='cash' AND NEW.payment_timing='on_delivery' AND NOT NEW.requires_prepayment)
     OR (NEW.payment_method IN ('qr','bank_transfer') AND NEW.payment_timing='now' AND NEW.requires_prepayment))
   AND EXISTS(SELECT 1 FROM umma_private.cafe_green_quote_requests WHERE used_order_id=OLD.id AND grab_service_id IS NOT NULL)
 THEN RETURN NEW; END IF;
$body$||anchor);
END $migration$;
-- Serialize guest proof insertion against switching and reject a receipt for a previous channel.
CREATE FUNCTION umma_private.guard_guest_proof_channel() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $function$
DECLARE o public.cafe_orders%rowtype; expected_ text;
BEGIN
 IF NEW.customer_telegram_id IS NOT NULL THEN RETURN NEW; END IF;
 SELECT * INTO o FROM public.cafe_orders WHERE id=NEW.order_id FOR UPDATE;
 IF NOT FOUND OR o.payment_status<>'pending' OR o.status IN ('completed','cancelled') THEN RAISE EXCEPTION 'PAYMENT_SWITCH_CLOSED'; END IF;
 expected_:=CASE WHEN o.payment_method='qr' THEN 'VN'
  WHEN o.payment_method='bank_transfer' AND o.rub_payment_kopecks IS NOT NULL THEN 'RU'
  WHEN o.payment_method='bank_transfer' THEN (SELECT CASE currency WHEN 'KZT' THEN 'KZ' WHEN 'USDT' THEN 'CRYPTO' END FROM umma_private.cafe_counter_foreign_payments WHERE order_id=o.id) END;
 IF expected_ IS NULL OR NEW.bank_country IS DISTINCT FROM expected_ THEN RAISE EXCEPTION 'PAYMENT_SWITCH_CHANGED'; END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION umma_private.guard_guest_proof_channel() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cafe_guest_proof_channel_guard BEFORE INSERT ON public.cafe_transfer_proofs
FOR EACH ROW EXECUTE FUNCTION umma_private.guard_guest_proof_channel();
COMMIT;
