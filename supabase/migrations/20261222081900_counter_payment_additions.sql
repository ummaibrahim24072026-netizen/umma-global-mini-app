-- Keep existing payment and stock guards; extend unpaid counter orders to add-only electronic edits.
DO $migration$
DECLARE definition text;
BEGIN
  definition := pg_get_functiondef('public.cafe_counter_order_edit(bigint,uuid,text,jsonb,jsonb)'::regprocedure);
  IF position($old$OR bill.payment_method <> 'cash' OR bill.delivery_status$old$ IN definition)=0 THEN RAISE EXCEPTION 'Counter payment edit migration: source changed'; END IF;
  EXECUTE replace(definition, $old$OR bill.payment_method <> 'cash' OR bill.delivery_status$old$, $new$OR bill.payment_method NOT IN ('cash','qr','bank_transfer') OR bill.delivery_status$new$);
  definition := pg_get_functiondef('public.cafe_counter_order_edit(bigint,uuid,text,jsonb,jsonb)'::regprocedure);
  IF position($old$  -- Process reductions first so replacements can use the portions just released.$old$ IN definition)=0 THEN RAISE EXCEPTION 'Counter payment edit migration: source changed'; END IF;
  EXECUTE replace(definition, $old$  -- Process reductions first so replacements can use the portions just released.$old$, $new$  -- Electronic payments may only gain items, after the cashier checks that money has not arrived.
  IF bill.payment_method <> 'cash' AND (
    jsonb_array_length(p_changes) <> 0 OR jsonb_array_length(p_additions) = 0
    OR EXISTS (SELECT FROM jsonb_array_elements(p_additions) WHERE value->'paymentNotReceived' IS DISTINCT FROM 'true'::jsonb)
  ) THEN RAISE EXCEPTION 'COUNTER_EDIT_CLOSED'; END IF;

  -- Process reductions first so replacements can use the portions just released.$new$);
  definition := pg_get_functiondef('public.cafe_counter_order_edit(bigint,uuid,text,jsonb,jsonb)'::regprocedure);
  IF position($old$  UPDATE public.cafe_payment_screens SET cash_received_preview = NULL WHERE order_id = p_order;
  INSERT INTO public.cafe_order_events$old$ IN definition)=0 THEN RAISE EXCEPTION 'Counter payment edit migration: source changed'; END IF;
  EXECUTE replace(definition, $old$  UPDATE public.cafe_payment_screens SET cash_received_preview = NULL WHERE order_id = p_order;
  INSERT INTO public.cafe_order_events$old$, $new$  -- A foreign-currency quote belongs to the old amount. Clear it atomically via the existing switch guard.
  IF bill.payment_method = 'bank_transfer' THEN
    PERFORM public.cafe_counter_foreign_payment(p_actor, 'switch', jsonb_build_object(
      'orderId', p_order, 'method', 'cash', 'expectedMethod', coalesce(
        (SELECT channel FROM umma_private.cafe_counter_foreign_payments WHERE order_id=p_order), 'bank_transfer')));
    SELECT * INTO bill FROM public.cafe_orders WHERE id=p_order;
  END IF;
  UPDATE public.cafe_payment_screens SET cash_received_preview = NULL WHERE order_id = p_order;
  INSERT INTO public.cafe_order_events$new$);
  definition := pg_get_functiondef('public.cafe_counter_foreign_payment(bigint,text,jsonb)'::regprocedure);
  IF position($old$IF table_bill AND sale.payment_status='pending'
        AND sale.total_vnd IS DISTINCT FROM (p_args->>'expectedAmount')::numeric$old$ IN definition)=0 THEN RAISE EXCEPTION 'Counter payment edit migration: source changed'; END IF;
  EXECUTE replace(definition, $old$IF table_bill AND sale.payment_status='pending'
        AND sale.total_vnd IS DISTINCT FROM (p_args->>'expectedAmount')::numeric$old$, $new$IF sale.payment_status='pending' AND (table_bill OR p_args ? 'expectedAmount' OR EXISTS (
        SELECT FROM public.cafe_order_events WHERE order_id=sale.id AND note LIKE 'Корректировка стойки:%'
      )) AND sale.total_vnd IS DISTINCT FROM (p_args->>'expectedAmount')::numeric$new$);
END;
$migration$;