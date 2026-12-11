BEGIN;

DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.cafe_counter_foreign_payment(bigint,text,jsonb)'::regprocedure);
  delivery_scope text := $scope$AND (order_type IN ('pickup','dine_in') OR (order_type='delivery'$scope$;
  settlement text := $scope$  IF p_action IN ('switch','settle') THEN$scope$;
BEGIN
  IF strpos(definition,delivery_scope)=0 OR strpos(definition,settlement)=0 THEN
    RAISE EXCEPTION 'Counter payment definition changed';
  END IF;
  -- Read the legacy bank-payment state for customer deliveries at the assigned cafe.
  definition := replace(definition,delivery_scope,$body$AND (order_type IN ('pickup','dine_in') OR
      (p_action='details' AND created_via='customer' AND payment_method='bank_transfer'
        AND NOT EXISTS (SELECT 1 FROM umma_private.cafe_counter_foreign_payments WHERE order_id=cafe_orders.id)) OR
      (p_action='settle' AND created_via='customer' AND payment_method='qr'
        AND umma_private.is_cafe_guest_checkout(cafe_orders.id)) OR (order_type='delivery'$body$);
  -- A cashier can attest to a VietQR credit after checking the cafe's bank account.
  definition := replace(definition,settlement,$body$  IF p_action='settle' AND sale.created_via='customer' AND sale.payment_method='qr'
     AND umma_private.is_cafe_guest_checkout(sale.id) THEN
    IF p_args->>'expectedMethod' IS DISTINCT FROM 'qr'
       OR sale.total_vnd IS DISTINCT FROM (p_args->>'expectedAmount')::numeric THEN
      RAISE EXCEPTION 'COUNTER_METHOD_CHANGED';
    END IF;
    IF sale.status IN ('completed','cancelled') OR sale.payment_status NOT IN ('pending','paid') THEN
      RAISE EXCEPTION 'COUNTER_CLOSED';
    END IF;
    IF p_args->'verified' IS DISTINCT FROM 'true'::jsonb THEN
      RAISE EXCEPTION 'COUNTER_INVALID';
    END IF;
    DECLARE
      previous_verification text := current_setting('umma.counter_verified_qr',true);
      receipt jsonb;
    BEGIN
      PERFORM set_config('umma.counter_verified_qr',sale.id::text || ':' || p_actor::text,true);
      receipt := public.update_cafe_order_payment_cash(sale.id,p_actor,'paid',
        'Стойка · поступление VietQR сверено в банке',NULL,NULL);
      PERFORM set_config('umma.counter_verified_qr',coalesce(previous_verification,''),true);
      RETURN receipt;
    END;
  END IF;

$body$||settlement);
  EXECUTE definition;
END
$migration$;

CREATE OR REPLACE FUNCTION umma_private.confirm_guest_transfer_proof()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $function$
BEGIN
  IF NEW.payment_method NOT IN ('qr','bank_transfer') OR NOT umma_private.is_cafe_guest_checkout(NEW.id) THEN
    RETURN NEW;
  END IF;

  IF NEW.paid_by_telegram_id IS NULL THEN RAISE EXCEPTION 'GUEST_PAYMENT_PROOF_REQUIRED'; END IF;
  UPDATE public.cafe_transfer_proofs
    SET review_status='confirmed', reviewed_by_telegram_id=NEW.paid_by_telegram_id, reviewed_at=now()
    WHERE order_id=NEW.id AND review_status='pending';
  IF NOT FOUND AND (
    NEW.payment_method <> 'qr' OR current_setting('umma.counter_verified_qr',true)
      IS DISTINCT FROM (NEW.id::text || ':' || NEW.paid_by_telegram_id::text)
  ) THEN
    RAISE EXCEPTION 'GUEST_PAYMENT_PROOF_REQUIRED';
  END IF;
  RETURN NEW;
END
$function$;

COMMIT;
