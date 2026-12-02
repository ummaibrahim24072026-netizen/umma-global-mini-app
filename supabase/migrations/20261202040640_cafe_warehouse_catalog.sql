-- Show this cafe’s stock and the cafe purchasing catalog, including unsupplied items.
CREATE OR REPLACE FUNCTION public.cafe_ingredients_list(p_actor bigint,p_location uuid,p_day date) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE items jsonb;docs jsonb;total bigint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(SELECT 1 FROM telegram_users u WHERE u.telegram_id=p_actor AND u.is_active AND (u.role='super_admin' OR (u.role IN ('employee','admin') AND EXISTS(SELECT 1 FROM cafe_staff s WHERE s.telegram_id=p_actor AND s.location_id=p_location AND s.is_active AND s.staff_role IN ('kitchen','manager'))))) THEN RAISE EXCEPTION 'Ingredient access denied';END IF;
 IF p_day IS NULL OR NOT EXISTS(SELECT 1 FROM locations WHERE id=p_location AND is_active AND location_type='cafe') THEN RAISE EXCEPTION 'Cafe/date unavailable';END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'name', s.name_ru,
    'itemType', s.item_type,
    'unit', s.base_unit,
    'quantity', coalesce(b.quantity_on_hand, 0),
    'averageCostVnd', b.average_unit_cost_vnd,
    'lastPurchaseCostVnd', latest.unit_cost_vnd
  ) ORDER BY s.name_ru, s.id), '[]'::jsonb)
  INTO items
  FROM stock_items s
  LEFT JOIN stock_balances b ON b.stock_item_id = s.id AND b.location_id = p_location
  LEFT JOIN LATERAL (
    SELECT x.unit_cost_vnd
    FROM purchase_items x
    JOIN purchase_documents d ON d.id = x.purchase_document_id
    WHERE x.stock_item_id = s.id AND d.location_id = p_location AND d.status = 'posted'
    ORDER BY d.purchase_date DESC, d.posted_at DESC NULLS LAST, x.created_at DESC, x.id DESC
    LIMIT 1
  ) latest ON true
  WHERE s.linked_product_id IS NULL
    AND s.is_active
    AND coalesce(s.sku, '') NOT LIKE ALL (ARRAY['TMP-ING-%', 'B2B-STOCK-%', 'UMMA-B2B-DEMO-%'])
    AND (b.id IS NOT NULL OR starts_with(coalesce(s.sku, ''), 'UMMA-CAFE-STOCK-'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',d.id,'date',d.purchase_date,'totalVnd',d.subtotal_vnd,'note',d.notes,'items',(SELECT jsonb_agg(jsonb_build_object('name',s.name_ru,'unit',s.base_unit,'quantity',x.quantity,'unitCostVnd',x.unit_cost_vnd,'totalVnd',x.line_total_vnd) ORDER BY s.name_ru) FROM purchase_items x JOIN stock_items s ON s.id=x.stock_item_id WHERE x.purchase_document_id=d.id)) ORDER BY d.created_at DESC),'[]'),coalesce(sum(d.subtotal_vnd),0) INTO docs,total FROM purchase_documents d WHERE d.location_id=p_location AND d.purchase_date=p_day AND d.status='posted' AND EXISTS(SELECT 1 FROM purchase_items x WHERE x.purchase_document_id=d.id) AND NOT EXISTS(SELECT 1 FROM purchase_items x JOIN stock_items s ON s.id=x.stock_item_id WHERE x.purchase_document_id=d.id AND (s.item_type<>'raw_material' OR s.linked_product_id IS NOT NULL));
 RETURN jsonb_build_object('ok',true,'stock',items,'purchases',docs,'dayTotalVnd',total);
END $$;
