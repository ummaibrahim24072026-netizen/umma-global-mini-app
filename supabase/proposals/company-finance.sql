-- Draft only; not applied to the production database.
-- One compact owner-only read of all connected units. Financial writes stay in existing workflows.
CREATE OR REPLACE FUNCTION public.umma_company_finance_summary(p_actor bigint, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  starts timestamptz := p_from::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
  ends timestamptz := (p_to+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh';
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_to-p_from NOT BETWEEN 0 AND 30 THEN RAISE EXCEPTION 'COMPANY_FINANCE_PERIOD'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.telegram_users WHERE telegram_id=p_actor AND is_active AND role='super_admin') THEN
    RAISE EXCEPTION 'COMPANY_FINANCE_ACCESS';
  END IF;
  RETURN (
  WITH units AS (
    SELECT 'cafe:'||l.id AS key,l.id AS location_id,l.id AS unit_id,l.name,'cafe' AS kind,l.is_active AS active, true AS sales_enabled
    FROM public.locations l WHERE l.location_type IN ('cafe','restaurant')
    UNION ALL
    SELECT 'market:'||w.id,w.location_id,w.id,w.name,'market',w.is_active,w.sales_enabled FROM public.market_warehouses w
  ),
  placed AS (
    SELECT CASE WHEN o.source_module='cafe' THEN 'cafe:'||o.location_id WHEN o.source_module='market' THEN 'market:'||m.warehouse_id END AS key,
      count(*) AS orders,coalesce(sum(o.total_vnd) FILTER(WHERE o.status<>'cancelled'),0) AS order_value
    FROM public.cafe_orders o LEFT JOIN public.market_orders m ON m.order_id=o.id
    WHERE o.created_at>=starts AND o.created_at<ends GROUP BY 1
  ),
  received AS (
    SELECT CASE WHEN o.source_module='cafe' THEN 'cafe:'||o.location_id WHEN o.source_module='market' THEN 'market:'||m.warehouse_id END AS key,
      r.order_id,r.amount_vnd,
      CASE WHEN r.payment_method='cash' AND o.payment_timing='on_delivery' THEN 'courier'
           WHEN r.payment_method='cash' THEN 'cash'
           WHEN r.payment_method='qr' THEN 'qr'
           WHEN r.payment_method='bank_transfer' AND EXISTS(
             SELECT 1 FROM umma_private.cafe_counter_foreign_payments f WHERE f.order_id=o.id AND f.transaction_ref IS NOT NULL AND f.currency='USDT'
           ) THEN 'other'
           WHEN r.payment_method='bank_transfer' THEN 'transfer' ELSE 'other' END AS method
    FROM public.cafe_payment_receipts r
    JOIN public.cafe_orders o ON o.id=r.order_id AND o.location_id=r.location_id
    LEFT JOIN public.market_orders m ON m.order_id=o.id
    WHERE r.receipt_status='confirmed' AND r.collected_at>=starts AND r.collected_at<ends
  ),
  receipts AS (
    SELECT key,count(DISTINCT order_id) AS paid,coalesce(sum(amount_vnd),0) AS gross,
      coalesce(sum(amount_vnd) FILTER(WHERE method='qr'),0) AS qr,
      coalesce(sum(amount_vnd) FILTER(WHERE method='cash'),0) AS cash,
      coalesce(sum(amount_vnd) FILTER(WHERE method='transfer'),0) AS transfer,
      coalesce(sum(amount_vnd) FILTER(WHERE method='courier'),0) AS courier,
      coalesce(sum(amount_vnd) FILTER(WHERE method='other'),0) AS other
    FROM received GROUP BY key
  ),
  returns AS (
    SELECT 'cafe:'||f.location_id AS key,f.amount_vnd FROM public.cafe_order_refunds f JOIN public.cafe_orders o ON o.id=f.order_id
      WHERE o.source_module='cafe' AND f.refunded_at>=starts AND f.refunded_at<ends
    UNION ALL
    SELECT 'market:'||m.warehouse_id,f.amount_vnd FROM public.market_refunds f JOIN public.market_orders m ON m.order_id=f.order_id
      JOIN public.cafe_orders o ON o.id=m.order_id WHERE o.source_module='market' AND f.created_at>=starts AND f.created_at<ends
  ),
  refund_totals AS (SELECT key,sum(amount_vnd) AS refunded FROM returns GROUP BY key),
  financial_units AS (
    SELECT u.*,coalesce(p.orders,0) AS orders,coalesce(p.order_value,0) AS order_value,
      coalesce(r.paid,0) AS paid,coalesce(r.gross,0) AS gross,coalesce(r.qr,0) AS qr,
      coalesce(r.cash,0) AS cash,coalesce(r.transfer,0) AS transfer,coalesce(r.courier,0) AS courier,
      coalesce(r.other,0) AS other,coalesce(f.refunded,0) AS refunded
    FROM units u LEFT JOIN placed p USING(key) LEFT JOIN receipts r USING(key) LEFT JOIN refund_totals f USING(key)
    WHERE u.active OR p.orders>0 OR r.gross>0 OR f.refunded>0
  ),
  -- Physical-location journal is deliberately separate: a café and Market may share the same till/location.
  expenses AS (
    SELECT l.id AS location_id,l.name,l.location_type,
      l.is_active AS active,coalesce(sum(e.amount_vnd) FILTER(WHERE e.source_type='purchase_payment'),0) AS purchases,
      coalesce(sum(e.amount_vnd) FILTER(WHERE e.source_type='operating_expense'),0) AS operating,
      coalesce(sum(e.amount_vnd) FILTER(WHERE e.source_type NOT IN ('purchase_payment','operating_expense','refund')),0) AS other
    FROM public.locations l LEFT JOIN public.cafe_financial_entries e ON e.location_id=l.id AND e.transaction_type='expense'
       AND e.transaction_at>=starts AND e.transaction_at<ends
    GROUP BY l.id,l.name,l.location_type,l.is_active HAVING l.is_active OR count(e.id)>0
  ),
  credit AS (
    SELECT coalesce(sum(payment_amount_vnd),0) AS amount FROM public.cafe_counter_issues
      WHERE kind='credit' AND paid_at>=starts AND paid_at<ends
  ),
  b2b AS (
    SELECT coalesce(sum(amount_vnd),0) AS amount FROM public.b2b_payments
      WHERE status='verified' AND received_at>=starts AND received_at<ends
  )
  SELECT jsonb_build_object(
    'units',coalesce((SELECT jsonb_agg(to_jsonb(f) ORDER BY kind,name,key) FROM financial_units f),'[]'::jsonb),
    'expenses',coalesce((SELECT jsonb_agg(to_jsonb(e) ORDER BY name,location_id) FROM expenses e),'[]'::jsonb),
    'unallocatedReceipts',coalesce((SELECT sum(gross) FROM receipts r WHERE NOT EXISTS(SELECT 1 FROM units u WHERE u.key=r.key)),0),
    'unallocatedRefunds',coalesce((SELECT sum(refunded) FROM refund_totals r WHERE NOT EXISTS(SELECT 1 FROM units u WHERE u.key=r.key)),0),
    'creditReceipts',(SELECT amount FROM credit),'unallocatedWholesale',(SELECT amount FROM b2b)
  ));
END $$;
REVOKE ALL ON FUNCTION public.umma_company_finance_summary(bigint,date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.umma_company_finance_summary(bigint,date,date) TO service_role;
