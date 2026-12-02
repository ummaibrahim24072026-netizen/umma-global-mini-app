BEGIN;

-- Owner-only preview using the current Cafe sources. There are no stock writes.
CREATE FUNCTION public.cafe_owner_opening_review(p_actor bigint, p_location uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  report jsonb;
BEGIN
  IF umma_private.owner_permission(p_actor, p_location) IS DISTINCT FROM 'owner' THEN
    RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
  END IF;

  WITH cafe_locations AS (
    SELECT id FROM public.locations WHERE id = p_location AND is_active AND location_type IN ('cafe', 'restaurant')
  ), main_stock AS (
    SELECT b.location_id, s.id AS stock_item_id, s.linked_product_id AS product_id,
           s.name_ru, s.name_vi, s.name_en, s.item_type, s.base_unit, s.is_active,
           b.quantity_on_hand AS quantity, b.quantity_reserved AS reserved,
           NULLIF(b.average_unit_cost_vnd, 0) AS unit_cost_vnd
    FROM public.stock_balances b
    JOIN cafe_locations l ON l.id = b.location_id
    JOIN public.stock_items s ON s.id = b.stock_item_id
    WHERE (b.quantity_on_hand <> 0 OR b.quantity_reserved <> 0)
      AND NOT EXISTS (SELECT 1 FROM public.market_product_variants m WHERE m.stock_item_id = s.id)
      AND NOT starts_with(coalesce(s.sku, ''), 'TMP-ING-')
      AND NOT starts_with(coalesce(s.sku, ''), 'B2B-STOCK-')
      AND NOT starts_with(coalesce(s.sku, ''), 'UMMA-B2B-DEMO-')
  ), kitchen_stock AS (
    SELECT k.location_id, s.id, s.linked_product_id, s.name_ru, s.name_vi, s.name_en, s.item_type, s.base_unit,
           s.is_active, k.quantity, 0::numeric, k.unit_cost
    FROM umma_private.owner_kitchen k
    JOIN cafe_locations l ON l.id = k.location_id
    JOIN public.stock_items s ON s.id = k.item_id
    WHERE k.quantity <> 0
      AND NOT EXISTS (SELECT 1 FROM public.market_product_variants m WHERE m.stock_item_id = s.id)
      AND NOT starts_with(coalesce(s.sku, ''), 'TMP-ING-')
      AND NOT starts_with(coalesce(s.sku, ''), 'B2B-STOCK-')
      AND NOT starts_with(coalesce(s.sku, ''), 'UMMA-B2B-DEMO-')
  ), ready_stock AS (
    SELECT i.location_id, s.id, p.id, p.name_ru, p.name_vi, p.name_en, 'finished_good'::text, 'portion'::text,
           p.is_active AND coalesce(s.is_active, true),
           CASE WHEN i.ready_stock_confirmed THEN i.quantity END,
           i.reserved_quantity, valuation.unit_cost
    FROM public.inventory i
    JOIN cafe_locations l ON l.id = i.location_id
    JOIN public.products p ON p.id = i.product_id AND p.product_type = 'cafe'
    LEFT JOIN public.stock_items s ON s.linked_product_id = p.id
    LEFT JOIN LATERAL (
      SELECT c.unit_cost
      FROM umma_private.owner_ready_cost c
      WHERE c.location_id = i.location_id AND c.product_id = p.id AND c.event_type = 'valuation'
      ORDER BY c.id DESC
      LIMIT 1
    ) valuation ON true
    WHERE (i.quantity <> 0 OR i.reserved_quantity <> 0)
      AND NOT EXISTS (
        SELECT 1 FROM umma_private.cafe_stock_pieces v WHERE v.piece_product_id = p.id
      )
  ), stock_sources(location_id, stock_item_id, product_id, name_ru, name_vi, name_en, item_type, base_unit,
                   is_active, quantity, reserved, unit_cost_vnd, source) AS (
    SELECT s.*, 'warehouse' FROM main_stock s
    UNION ALL SELECT s.*, 'kitchen' FROM kitchen_stock s
    UNION ALL SELECT s.*, 'ready_menu' FROM ready_stock s
  ), review AS (
    SELECT s.*,
           CASE WHEN s.quantity IS NULL THEN 'quantity_unconfirmed'
                WHEN s.quantity < 0 OR s.reserved < 0 OR s.reserved > s.quantity THEN 'invalid_balance'
                WHEN NOT s.is_active THEN 'inactive_item'
                WHEN s.source <> 'ready_menu' AND s.product_id IS NOT NULL THEN 'linked_accounting_balance'
                WHEN s.stock_item_id IS NULL THEN 'stock_item_missing'
                ELSE 'candidate' END AS opening_status,
           CASE WHEN s.unit_cost_vnd IS NULL THEN 'unvalued' ELSE 'recorded_unverified' END AS valuation_status
    FROM stock_sources s
  ),
  report_rows AS (
    SELECT location_id, stock_item_id, product_id, name_ru, name_vi, name_en, item_type, base_unit, source,
           quantity, reserved, quantity - reserved AS available,
           unit_cost_vnd, opening_status, valuation_status,
           CASE WHEN opening_status = 'candidate' THEN quantity * unit_cost_vnd END AS recorded_value_vnd
    FROM review
  )
  SELECT jsonb_build_object(
    'asOf', statement_timestamp(),
    'candidateCount', count(*) FILTER (WHERE opening_status = 'candidate'),
    'unvaluedCount', count(*) FILTER (WHERE opening_status = 'candidate' AND unit_cost_vnd IS NULL),
    'reviewCount', count(*) FILTER (WHERE opening_status <> 'candidate'),
    'rows', coalesce(jsonb_agg(to_jsonb(r) ORDER BY item_type, name_ru, source, stock_item_id, product_id), '[]'::jsonb)
  )
  INTO report
  FROM report_rows r;

  RETURN report;
END
$$;

REVOKE ALL ON FUNCTION public.cafe_owner_opening_review(bigint, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_owner_opening_review(bigint, uuid) TO service_role;

COMMIT;
