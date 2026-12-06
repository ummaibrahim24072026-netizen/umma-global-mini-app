DO $$
DECLARE
  definition text := pg_get_functiondef('public.cafe_counter_order_edit(bigint,uuid,text,jsonb,jsonb)'::regprocedure);
  before_text constant text := $before$  IF remaining = 0 THEN RAISE EXCEPTION 'COUNTER_EDIT_EMPTY'; END IF;$before$;
  after_text constant text := $after$  IF remaining = 0 THEN
    -- The line edits above released only the reservations that this order held.
    -- Use the usual cancellation transition for an empty bill and its history.
    PERFORM public.update_cafe_order_status(p_order, p_actor, 'cancelled',
      'Корректировка стойки: удалены все позиции · ' || array_to_string(audit, '; '));
    UPDATE public.cafe_orders
    SET subtotal_vnd = 0, total_vnd = 0, delivery_fee_vnd = 0, discount_vnd = 0,
      preorder_waiting = false, preorder_expected_at = NULL, stock_reserved_until = NULL,
      updated_at = clock_timestamp()
    WHERE id = p_order;
    UPDATE public.cafe_payment_screens SET cash_received_preview = NULL WHERE order_id = p_order;
    RETURN jsonb_build_object('ok', true, 'status', 'cancelled', 'totalVnd', 0);
  END IF;$after$;
BEGIN
  IF strpos(definition, before_text) = 0 THEN
    RAISE EXCEPTION 'Unexpected definition of cafe_counter_order_edit';
  END IF;
  EXECUTE replace(definition, before_text, after_text);
END;
$$;
