DO $migration$
DECLARE catalog_def text; reserve_def text; old_catalog text; old_reserve text;
BEGIN
 SELECT pg_get_functiondef('public.cafe_ready_catalog(uuid)'::regprocedure) INTO catalog_def;
 old_catalog:=catalog_def;
 catalog_def:=replace(catalog_def, '''stockManaged'',managed,''available'',CASE WHEN managed THEN', '''stockManaged'',(managed AND coalesce(p.sku,'''') NOT IN (''UMMA-CAFE-GREEN-TEA-900'',''UMMA-CAFE-BLACK-TEA-LEMON-900'')),''available'',CASE WHEN managed AND coalesce(p.sku,'''') NOT IN (''UMMA-CAFE-GREEN-TEA-900'',''UMMA-CAFE-BLACK-TEA-LEMON-900'') THEN');
 IF catalog_def=old_catalog THEN RAISE EXCEPTION 'Unexpected catalog definition'; END IF;
 SELECT pg_get_functiondef('public.reserve_cafe_inventory_for_order_item()'::regprocedure) INTO reserve_def;
 old_reserve:=reserve_def;
 reserve_def:=replace(reserve_def, '  v_stock_checks_paused:=umma_private.cafe_stock_checks_paused(v_location_id);', $new$  -- Tea is prepared to order; no finished-portion stock is reserved.
  IF v_product.sku IN ('UMMA-CAFE-GREEN-TEA-900','UMMA-CAFE-BLACK-TEA-LEMON-900') THEN
    PERFORM 1 FROM public.cafe_orders WHERE id=NEW.order_id AND status NOT IN ('completed','cancelled') FOR UPDATE;
    IF NOT FOUND OR NEW.quantity IS NULL OR NEW.quantity<=0 OR NEW.quantity>99 OR NEW.quantity<>trunc(NEW.quantity) OR NEW.preorder_batch_revision IS NOT NULL THEN
      RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: %',v_product.name_ru;
    END IF;
    NEW.ready_stock_state:=NULL;
    NEW.accounting_stock_item_id:=NULL;
    NEW.unit_price_vnd:=v_product.price_vnd;
    RETURN NEW;
  END IF;
  v_stock_checks_paused:=umma_private.cafe_stock_checks_paused(v_location_id);$new$);
 IF reserve_def=old_reserve THEN RAISE EXCEPTION 'Unexpected reservation definition'; END IF;
 EXECUTE catalog_def;
 EXECUTE reserve_def;
END
$migration$;
