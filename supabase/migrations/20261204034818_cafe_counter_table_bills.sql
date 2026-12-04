BEGIN;

CREATE FUNCTION pg_temp.patch_table_bill_function(target regprocedure, before_text text, after_text text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE definition text := pg_get_functiondef(target);
BEGIN
  IF strpos(definition, before_text) = 0 THEN
    RAISE EXCEPTION 'Unexpected definition of %', target;
  END IF;
  EXECUTE replace(definition, before_text, after_text);
END;
$$;

SELECT pg_temp.patch_table_bill_function('public.cafe_self_service_guard()',
$old$ -- The requirement belongs to the order and cannot be cleared by changing its type.$old$,
$new$ -- Staff select deferred payment in the same transaction that creates the table order.
 IF OLD.source_module='cafe' AND OLD.created_via='staff'
   AND OLD.order_type='dine_in' AND OLD.customer_telegram_id IS NULL
   AND OLD.customer_name ~* '^Стол[[:space:]]*№?[[:space:]]*[1-6]$'
   AND OLD.status='pending' AND NEW.status='pending'
   AND OLD.payment_status='pending' AND NEW.payment_status='pending'
   AND OLD.payment_timing='now' AND NEW.payment_timing='later'
   AND NOT OLD.preorder_waiting AND NOT NEW.preorder_waiting
 THEN
   NEW.requires_prepayment:=false;
   RETURN NEW;
 END IF;
 -- The requirement belongs to the order and cannot be cleared by changing its type.$new$);

SELECT pg_temp.patch_table_bill_function('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
$old$  current_method text;$old$,
$new$  current_method text;
  table_bill boolean := false;$new$);

SELECT pg_temp.patch_table_bill_function('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
$old$    IF sale.created_via IS DISTINCT FROM 'staff' OR (sale.order_type='dine_in' AND sale.payment_timing<>'now')$old$,
$new$    table_bill := sale.created_via='staff' AND sale.order_type='dine_in'
      AND sale.payment_timing='later' AND NOT sale.requires_prepayment
      AND coalesce(sale.customer_name ~* '^Стол[[:space:]]*№?[[:space:]]*[1-6]$', false);
    IF sale.created_via IS DISTINCT FROM 'staff' OR (sale.order_type='dine_in' AND sale.payment_timing<>'now' AND NOT table_bill)$new$);

SELECT pg_temp.patch_table_bill_function('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
$old$      RETURN public.update_cafe_order_payment_cash(sale.id,p_actor,'paid',NULL,$old$,
$new$      IF table_bill AND sale.payment_status='pending'
        AND sale.total_vnd IS DISTINCT FROM (p_args->>'expectedAmount')::numeric
      THEN RAISE EXCEPTION 'COUNTER_METHOD_CHANGED'; END IF;
      RETURN public.update_cafe_order_payment_cash(sale.id,p_actor,'paid',NULL,$new$);

SELECT pg_temp.patch_table_bill_function('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
$old$    IF NOT sale.requires_prepayment OR sale.payment_status<>'pending' OR sale.status IN ('completed','cancelled')$old$,
$new$    IF (NOT sale.requires_prepayment AND NOT table_bill) OR sale.payment_status<>'pending' OR sale.status IN ('completed','cancelled')$new$);

SELECT pg_temp.patch_table_bill_function('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
$old$  v_previous_status text;$old$,
$new$  v_previous_status text;
  v_table_bill boolean;$new$);

SELECT pg_temp.patch_table_bill_function('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
$old$  v_previous_status := v_order.status;$old$,
$new$  v_table_bill := v_order.source_module='cafe' AND v_order.created_via='staff'
    AND v_order.payment_timing='later' AND NOT v_order.requires_prepayment
    AND coalesce(v_order.customer_name ~* '^Стол[[:space:]]*№?[[:space:]]*[1-6]$', false);
  IF v_table_bill AND v_order.payment_method <> 'cash'
  THEN RAISE EXCEPTION 'Bill is already closed for additions while electronic payment is selected'; END IF;
  v_previous_status := v_order.status;$new$);

SELECT pg_temp.patch_table_bill_function('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
$old$quantity, combo_selection, unit_price_vnd)
    values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_quantity,v_item->'comboSelection',v_product.price_vnd);$old$,
$new$quantity, combo_selection, unit_price_vnd, created_at)
    values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_quantity,v_item->'comboSelection',v_product.price_vnd,clock_timestamp());$new$);

SELECT pg_temp.patch_table_bill_function('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
$old$        status=case when status='ready' then 'preparing' else status end,$old$,
$new$        status=case when status='ready' and v_table_bill then 'confirmed' when status='ready' then 'preparing' else status end,
        accepted_by_telegram_id=case when status='ready' and v_table_bill then null else accepted_by_telegram_id end,
        accepted_at=case when status='ready' and v_table_bill then null else accepted_at end,
        preparation_station=case when status='ready' and v_table_bill then null else preparation_station end,$new$);

DROP FUNCTION pg_temp.patch_table_bill_function(regprocedure,text,text);
COMMIT;
