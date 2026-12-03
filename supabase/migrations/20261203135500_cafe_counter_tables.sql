ALTER TABLE public.cafe_orders
  ADD COLUMN table_number smallint,
  ADD COLUMN table_revision integer NOT NULL DEFAULT 0,
  ADD COLUMN table_served_at timestamptz,
  ADD COLUMN table_first_served_at timestamptz,
  ADD COLUMN table_checkout_by bigint,
  ADD CONSTRAINT cafe_table_order_check CHECK (table_number IS NULL OR (
    table_number BETWEEN 1 AND 6 AND location_id IS NOT NULL
    AND source_module='cafe' AND created_via='staff' AND order_type='dine_in'
    AND payment_timing IS NOT DISTINCT FROM 'later' AND NOT requires_prepayment AND NOT preorder_waiting
  ));
ALTER TABLE public.cafe_order_items ADD COLUMN table_prepared boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX cafe_one_open_bill_per_numbered_table ON public.cafe_orders(location_id,table_number)
  WHERE table_number IS NOT NULL AND status NOT IN ('completed','cancelled');

-- Keep the existing stock, receipt, and authorization logic in the order functions.
DO $migration$
DECLARE patch record; definition text;
BEGIN
  FOR patch IN SELECT * FROM (VALUES
    ('public.execute_cafe_order_operation(bigint,uuid,text,jsonb)',
     'UPDATE public.cafe_orders SET payment_timing=v_payment_timing WHERE',
     $new$IF p_arguments ? 'p_table_number' AND (
      p_action<>'staffOrder' OR v_payment_timing<>'later'
      OR p_arguments->>'p_order_type' IS DISTINCT FROM 'dine_in'
      OR p_arguments->>'p_payment_method' IS DISTINCT FROM 'cash'
      OR coalesce(p_arguments->>'p_table_number','') !~ '^[1-6]$'
    ) THEN RAISE EXCEPTION 'Invalid table order'; END IF;
    UPDATE public.cafe_orders SET payment_timing=v_payment_timing,
      table_number=(p_arguments->>'p_table_number')::smallint WHERE$new$),
    ('public.cafe_self_service_guard()',
     ' NEW.requires_prepayment:=OLD.requires_prepayment OR',
     $new$ IF NEW.table_number IS NOT NULL THEN
   NEW.requires_prepayment:=false;
   NEW.stock_reserved_until:=NULL;
   RETURN NEW;
 END IF;
 NEW.requires_prepayment:=OLD.requires_prepayment OR$new$),
    ('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
     '  v_previous_status := v_order.status;',
     $new$  IF v_order.table_checkout_by IS NOT NULL THEN
    RAISE EXCEPTION 'TABLE_CHECKOUT_STARTED';
  END IF;
  v_previous_status := v_order.status;$new$),
    ('public.add_cafe_staff_order_items(bigint,uuid,jsonb)',
     $old$status=case when status='ready' then 'preparing' else status end,$old$,
     $new$status=CASE WHEN status='ready' THEN
          CASE WHEN table_number IS NULL THEN 'preparing' ELSE 'pending' END ELSE status END,
        accepted_by_telegram_id=CASE WHEN table_number IS NOT NULL AND status='ready' THEN NULL ELSE accepted_by_telegram_id END,
        accepted_at=CASE WHEN table_number IS NOT NULL AND status='ready' THEN NULL ELSE accepted_at END,
        preparation_station=CASE WHEN table_number IS NOT NULL AND status='ready' THEN NULL ELSE preparation_station END,
        table_revision=CASE WHEN table_number IS NOT NULL THEN table_revision+1 ELSE table_revision END,
        table_served_at=CASE WHEN table_number IS NOT NULL THEN NULL ELSE table_served_at END,$new$),
    ('public.update_cafe_order_status(uuid,bigint,text,text)',
     '  v_previous_status:=v_order.status;',
     $new$  v_previous_status:=v_order.status;
  IF v_order.table_number IS NOT NULL AND p_new_status='ready' THEN
    IF p_note IS DISTINCT FROM ('table_ready:'||v_order.table_revision::text) THEN
      RAISE EXCEPTION 'TABLE_ITEMS_CHANGED';
    END IF;
    p_note:='Блюда для стола готовы';
  END IF;
  IF p_new_status='cancelled' AND v_order.table_first_served_at IS NOT NULL THEN
    RAISE EXCEPTION 'TABLE_ALREADY_SERVED';
  END IF;$new$),
    ('public.update_cafe_order_status(uuid,bigint,text,text)',
     $old$  IF p_new_status='cancelled' THEN
    IF coalesce($old$,
     $new$  IF v_order.table_number IS NOT NULL AND p_new_status='ready' THEN
    UPDATE public.cafe_order_items SET table_prepared=true
    WHERE order_id=p_order_id AND NOT table_prepared;
  END IF;
  IF p_new_status='cancelled' THEN
    IF coalesce($new$),
    ('public.update_cafe_order_payment(uuid,bigint,text,text)',
     $old$  if v_order.status in ('completed','cancelled') then$old$,
     $new$  if v_order.status in ('completed','cancelled') AND NOT
    (v_order.table_number IS NOT NULL AND v_order.status='completed'
      AND v_order.payment_status='paid' AND p_payment_status='paid') then$new$),
    ('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
     $old$(sale.order_type='dine_in' AND sale.payment_timing<>'now')$old$,
     $new$(sale.order_type='dine_in' AND sale.payment_timing<>'now' AND sale.table_checkout_by IS NULL)$new$),
    ('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
     $old$IF NOT sale.requires_prepayment OR sale.payment_status<>'pending'$old$,
     $new$IF (NOT sale.requires_prepayment AND sale.table_checkout_by IS NULL) OR sale.payment_status<>'pending'$new$),
    ('public.cafe_counter_foreign_payment(bigint,text,jsonb)',
     $old$IF sale.status IN ('completed','cancelled') OR sale.payment_status NOT IN ('pending','paid')$old$,
     $new$IF (sale.status IN ('completed','cancelled') AND NOT
        (sale.table_number IS NOT NULL AND sale.status='completed' AND sale.payment_status='paid'))
        OR sale.payment_status NOT IN ('pending','paid')$new$),
    ('public.cafe_counter_fx_cash_settle(bigint,uuid,text,numeric,numeric,timestamptz)',
     $old$(sale.order_type='dine_in' AND sale.payment_timing<>'now')$old$,
     $new$(sale.order_type='dine_in' AND sale.payment_timing<>'now' AND sale.table_checkout_by IS NULL)$new$)
  ) AS edits(signature,old_text,new_text)
  LOOP
    definition:=pg_get_functiondef(patch.signature::regprocedure);
    IF strpos(definition,patch.old_text)=0 THEN
      RAISE EXCEPTION 'Table bill migration could not locate %',patch.signature;
    END IF;
    EXECUTE replace(definition,patch.old_text,patch.new_text);
  END LOOP;
END;
$migration$;

CREATE FUNCTION public.cafe_table_action(p_actor bigint,p_order uuid,p_action text,p_revision integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
DECLARE bill public.cafe_orders%rowtype;
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('serve','checkout') THEN RAISE EXCEPTION 'TABLE_INVALID'; END IF;
  SELECT * INTO bill FROM public.cafe_orders WHERE id=p_order AND table_number IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.telegram_users u WHERE u.telegram_id=p_actor AND u.is_active AND (
      u.role='super_admin' OR (u.role IN ('admin','employee') AND EXISTS (
        SELECT 1 FROM public.cafe_staff s WHERE s.telegram_id=p_actor AND s.location_id=bill.location_id
          AND s.is_active AND s.can_accept_payments AND s.staff_role IN ('manager','cashier','waiter','kitchen')
      ))
    )
  ) THEN RAISE EXCEPTION 'TABLE_ACCESS'; END IF;
  IF bill.status<>'ready' OR bill.payment_status<>'pending' OR bill.table_revision IS DISTINCT FROM p_revision THEN
    RAISE EXCEPTION 'TABLE_ITEMS_CHANGED';
  END IF;
  IF p_action='checkout' AND bill.table_served_at IS NULL THEN RAISE EXCEPTION 'TABLE_NOT_SERVED'; END IF;
  IF p_action='serve' AND bill.table_served_at IS NULL THEN
    UPDATE public.cafe_orders SET table_served_at=now(),table_first_served_at=coalesce(table_first_served_at,now()),updated_at=now()
    WHERE id=bill.id RETURNING * INTO bill;
    INSERT INTO public.cafe_order_events(order_id,actor_telegram_id,from_status,to_status,note)
    VALUES(bill.id,p_actor,'ready','ready','Блюда поданы на стол №'||bill.table_number);
  ELSIF p_action='checkout' AND bill.table_checkout_by IS NULL THEN
    UPDATE public.cafe_orders SET table_checkout_by=p_actor,updated_at=now() WHERE id=bill.id RETURNING * INTO bill;
  END IF;
  RETURN jsonb_build_object('ok',true,'servedAt',bill.table_served_at,'paymentMethod',bill.payment_method,'totalVnd',bill.total_vnd);
END;
$function$;
REVOKE ALL ON FUNCTION public.cafe_table_action(bigint,uuid,text,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_table_action(bigint,uuid,text,integer) TO service_role;

CREATE FUNCTION umma_private.close_paid_cafe_table_bill()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp
AS $function$
BEGIN
  IF NEW.table_checkout_by IS NULL OR NEW.table_served_at IS NULL OR NEW.status<>'ready' THEN
    RAISE EXCEPTION 'TABLE_NOT_SERVED';
  END IF;
  PERFORM public.update_cafe_order_status(NEW.id,coalesce(NEW.paid_by_telegram_id,NEW.table_checkout_by),
    'completed','Счёт стола оплачен и закрыт');
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION umma_private.close_paid_cafe_table_bill() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cafe_close_paid_table_bill AFTER UPDATE OF payment_status ON public.cafe_orders
  FOR EACH ROW WHEN (NEW.table_number IS NOT NULL AND NEW.payment_status='paid' AND OLD.payment_status IS DISTINCT FROM 'paid')
  EXECUTE FUNCTION umma_private.close_paid_cafe_table_bill();
