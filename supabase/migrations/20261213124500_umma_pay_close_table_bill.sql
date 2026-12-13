BEGIN;

CREATE FUNCTION umma_private.close_paid_table_from_umma_pay()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
DECLARE
  bill public.cafe_orders%ROWTYPE;
  actor_id bigint;
  failure_state text;
BEGIN
  SELECT * INTO bill
  FROM public.cafe_orders
  WHERE id = NEW.order_id
    AND source_module = 'cafe'
    AND created_via = 'staff'
    AND order_type = 'dine_in'
    AND payment_timing = 'later'
    AND requires_prepayment IS NOT TRUE
    AND preorder_waiting IS NOT TRUE
    AND customer_name ~* '^Стол[[:space:]]*№?[[:space:]]*[1-6]$'
    AND status = 'ready'
    AND payment_method = 'qr'
    AND payment_status = 'paid'
  FOR UPDATE;
  IF NOT FOUND THEN RETURN NEW; END IF;

  SELECT u.telegram_id INTO actor_id
  FROM public.telegram_users u
  WHERE u.is_active AND (
    u.role = 'super_admin'
    OR (u.telegram_id = bill.created_by_telegram_id AND u.role IN ('admin', 'employee')
      AND EXISTS (
        SELECT 1 FROM public.cafe_staff s
        WHERE s.telegram_id = u.telegram_id AND s.location_id = bill.location_id AND s.is_active
          AND (s.staff_role IN ('manager', 'cashier', 'waiter')
            OR (s.staff_role = 'kitchen' AND s.can_accept_payments))
      ))
  )
  ORDER BY (u.telegram_id IS DISTINCT FROM bill.created_by_telegram_id), u.telegram_id
  LIMIT 1;
  IF actor_id IS NULL THEN
    RAISE WARNING 'UMMA Pay: no authorized closer for table order %', bill.order_number;
    RETURN NEW;
  END IF;

  BEGIN
    PERFORM public.update_cafe_order_status(bill.id, actor_id, 'completed',
      'UMMA Pay · счёт столика закрыт автоматически после поступления QR-оплаты');
  EXCEPTION WHEN OTHERS THEN
    -- Keep the verified receipt available even if fulfillment needs manual attention.
    GET STACKED DIAGNOSTICS failure_state = RETURNED_SQLSTATE;
    RAISE WARNING 'UMMA Pay: table order % paid, closure failed (%)', bill.order_number, failure_state;
  END;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION umma_private.close_paid_table_from_umma_pay() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION umma_private.close_paid_table_from_umma_pay() TO service_role;

CREATE TRIGGER close_paid_table_from_umma_pay
AFTER UPDATE OF state ON umma_private.pay_events
FOR EACH ROW
WHEN (OLD.state IS DISTINCT FROM NEW.state AND NEW.state = 'confirmed' AND NEW.order_id IS NOT NULL)
EXECUTE FUNCTION umma_private.close_paid_table_from_umma_pay();

COMMIT;
