CREATE OR REPLACE FUNCTION public.cafe_manager_sales(p_actor bigint, p_location uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  starts timestamptz := p_from::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
  ends timestamptz := (p_to + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to - p_from NOT BETWEEN 0 AND 30 THEN
    RAISE EXCEPTION 'SALES_PERIOD';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.telegram_users u
    JOIN public.locations l ON l.id = p_location AND l.is_active AND l.location_type = 'cafe'
    WHERE u.telegram_id = p_actor AND u.is_active
      AND (u.role = 'super_admin' OR (
        u.role IN ('employee', 'admin') AND EXISTS (
          SELECT 1 FROM public.cafe_staff s
          WHERE s.telegram_id = p_actor AND s.location_id = l.id
            AND s.is_active AND s.staff_role = 'manager'
        )
      ))
  ) THEN
    RAISE EXCEPTION 'SALES_ACCESS';
  END IF;

  RETURN (
    WITH placed_rows AS (
      SELECT o.id AS order_id,o.order_number,o.created_at AS at,o.status,o.payment_status,
        o.total_vnd,o.payment_method,o.payment_timing
      FROM public.cafe_orders o
      WHERE o.location_id=p_location AND o.source_module='cafe'
        AND o.created_at>=starts AND o.created_at<ends
    ), placed AS (
      SELECT count(*) AS total,
        coalesce(sum(total_vnd) FILTER (WHERE status <> 'cancelled'),0) AS order_value,
        count(*) FILTER (WHERE status <> 'cancelled' AND payment_status = 'paid') AS paid,
        count(*) FILTER (WHERE status <> 'cancelled' AND payment_status = 'pending') AS pending,
        count(*) FILTER (WHERE status = 'cancelled') AS cancelled
      FROM placed_rows
    ), payments AS (
      SELECT r.id, o.id AS order_id, o.order_number, r.collected_at AS at, r.amount_vnd,
        CASE
          WHEN r.payment_method = 'cash' AND o.payment_timing = 'on_delivery' THEN 'courier'
          WHEN r.payment_method = 'cash' THEN 'cash'
          WHEN r.payment_method = 'qr' THEN 'qr'
          WHEN r.payment_method = 'bank_transfer' AND f.currency = 'USDT' THEN 'usdt'
          WHEN r.payment_method = 'bank_transfer' THEN 'transfer'
          ELSE 'other'
        END AS method,
        CASE WHEN r.payment_method = 'bank_transfer' AND f.currency <> 'USDT' THEN f.bank END AS bank,
        CASE
          WHEN r.payment_method = 'bank_transfer' THEN coalesce(f.currency, CASE WHEN o.rub_payment_kopecks IS NOT NULL THEN 'RUB' END)
          WHEN r.payment_method = 'cash' THEN fx.currency
        END AS currency,
        CASE
          WHEN r.payment_method = 'bank_transfer' THEN coalesce(f.amount, o.rub_payment_kopecks / 100.0)
          WHEN r.payment_method = 'cash' THEN fx.received_amount
        END AS original_amount,
        EXISTS (SELECT 1 FROM public.cafe_transfer_proofs pr WHERE pr.order_id = o.id) AS has_proof
      FROM public.cafe_payment_receipts r
      JOIN public.cafe_orders o ON o.id = r.order_id AND o.location_id = r.location_id
      LEFT JOIN umma_private.cafe_counter_foreign_payments f ON f.order_id = o.id AND f.transaction_ref IS NOT NULL
      LEFT JOIN umma_private.cafe_counter_fx_cash_receipts fx ON fx.order_id = o.id
      WHERE r.location_id = p_location AND o.source_module = 'cafe' AND r.receipt_status = 'confirmed'
        AND r.collected_at >= starts AND r.collected_at < ends
    ), refunds AS (
      SELECT f.id, o.id AS order_id, o.order_number, f.refunded_at AS at, f.amount_vnd, f.reason
      FROM public.cafe_order_refunds f
      JOIN public.cafe_orders o ON o.id = f.order_id AND o.location_id = f.location_id
      WHERE f.location_id = p_location AND o.source_module = 'cafe'
        AND f.refunded_at >= starts AND f.refunded_at < ends
    ), details AS (
      SELECT i.order_id, jsonb_agg(jsonb_build_object(
        'name', i.product_name_ru, 'quantity', i.quantity, 'total', i.line_total_vnd
      ) ORDER BY i.created_at, i.id) AS items
      FROM public.cafe_order_items i
      JOIN (SELECT order_id FROM payments UNION SELECT order_id FROM refunds UNION SELECT order_id FROM placed_rows) s USING (order_id)
      GROUP BY i.order_id
    )
    SELECT jsonb_build_object(
      'orders', (SELECT to_jsonb(placed) FROM placed),
      'orderRows', coalesce((SELECT jsonb_agg(to_jsonb(o) || jsonb_build_object(
        'items',d.items,
        'receipts',coalesce((SELECT jsonb_agg(jsonb_build_object('method',CASE
          WHEN r.payment_method='cash' AND o.payment_timing='on_delivery' THEN 'courier'
          WHEN r.payment_method='cash' THEN 'cash'
          WHEN r.payment_method='qr' THEN 'qr'
          WHEN r.payment_method='bank_transfer' AND EXISTS (SELECT 1 FROM umma_private.cafe_counter_foreign_payments f WHERE f.order_id=o.order_id AND f.transaction_ref IS NOT NULL AND f.currency='USDT') THEN 'usdt'
          WHEN r.payment_method='bank_transfer' THEN 'transfer' ELSE 'other' END,
          'amount_vnd',r.amount_vnd) ORDER BY r.collected_at,r.id) FROM public.cafe_payment_receipts r WHERE r.order_id=o.order_id AND r.location_id=p_location AND r.receipt_status='confirmed'),'[]'::jsonb),
        'refunded_vnd',coalesce((SELECT sum(f.amount_vnd) FROM public.cafe_order_refunds f WHERE f.order_id=o.order_id AND f.location_id=p_location),0)
      ) ORDER BY o.at DESC,o.order_id) FROM placed_rows o LEFT JOIN details d USING(order_id)), '[]'::jsonb),
      'payments', coalesce((SELECT jsonb_agg(to_jsonb(payments) || jsonb_build_object('items', d.items) ORDER BY at DESC, id DESC) FROM payments LEFT JOIN details d USING (order_id)), '[]'::jsonb),
      'refunds', coalesce((SELECT jsonb_agg(to_jsonb(refunds) || jsonb_build_object('items', d.items) ORDER BY at DESC, id DESC) FROM refunds LEFT JOIN details d USING (order_id)), '[]'::jsonb)
    )
  );
END;
$function$
;
REVOKE ALL ON FUNCTION public.cafe_manager_sales(bigint, uuid, date, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_manager_sales(bigint, uuid, date, date) TO service_role;
