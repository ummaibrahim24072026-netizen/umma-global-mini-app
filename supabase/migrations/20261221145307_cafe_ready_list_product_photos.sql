CREATE OR REPLACE FUNCTION public.cafe_ready_list(p_actor bigint, p_location uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT EXISTS(SELECT 1 FROM telegram_users u WHERE u.telegram_id=p_actor AND u.is_active AND (u.role='super_admin' OR (u.role IN ('admin','employee') AND EXISTS(SELECT 1 FROM cafe_staff s WHERE s.telegram_id=p_actor AND s.location_id=p_location AND s.is_active AND s.staff_role IN ('kitchen','manager','cashier'))))) THEN RAISE EXCEPTION 'Stock access denied'; END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name_ru,'sku',p.sku,'image_url',p.image_url,'saleRevision',s.revision,'saleEnabled',coalesce(s.selling AND NOT s.hidden AND p.cafe_assortment_type IS DISTINCT FROM 'request_only',false),'quickEditable',s.product_id IS NOT NULL AND p.cafe_assortment_type IS DISTINCT FROM 'request_only','piecesPerPortion',umma_private.cafe_stock_piece_count(p.id),'quantity',coalesce(CASE WHEN i.ready_stock_confirmed THEN i.quantity ELSE i.reserved_quantity END,0),'reserved',coalesce(i.reserved_quantity,0),'plannedReserved',coalesce(i.planned_reserved_quantity,0),'plannedQuantity',coalesce(i.planned_quantity,0),'plannedReadyAt',i.planned_ready_at,'planRevision',i.plan_revision,'confirmed',coalesce(i.ready_stock_confirmed,false),'state',coalesce(i.ready_stock_state,'preparing'),'available',CASE WHEN i.ready_stock_confirmed AND i.ready_stock_state='ready' AND i.is_available THEN greatest(0,i.quantity-i.reserved_quantity) ELSE 0 END) ORDER BY p.sort_order,p.name_ru),'[]') INTO result FROM products p LEFT JOIN inventory i ON i.product_id=p.id AND i.location_id=p_location LEFT JOIN umma_private.cafe_sale_settings s ON s.product_id=p.id AND s.location_id=p_location WHERE p.product_type='cafe' AND p.is_active AND NOT EXISTS (SELECT 1 FROM cafe_combos c WHERE c.product_id=p.id) AND umma_private.cafe_stock_product(p.id)=p.id AND NOT p.catalog_preview AND p.price_vnd>0;
 RETURN jsonb_build_object('ok',true,'products',result);
END $function$
;
