ALTER TABLE public.locations
  ADD COLUMN cafe_stock_checks_paused boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.locations.cafe_stock_checks_paused IS
  'Allow Cafe sales without stock reservations while opening balances are counted. Set false after reconciliation.';

CREATE FUNCTION umma_private.cafe_stock_checks_paused(p_location uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce((SELECT cafe_stock_checks_paused FROM public.locations
    WHERE id=p_location AND location_type='cafe'),false)
$$;

REVOKE ALL ON FUNCTION umma_private.cafe_stock_checks_paused(uuid) FROM PUBLIC,anon,authenticated;

-- Keep pricing, option validation and settlement of existing reservations in the existing routines.
CREATE FUNCTION pg_temp.patch_cafe_stock(p_function regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE source text := pg_get_functiondef(p_function);
BEGIN
  IF source IS NULL OR length(source)-length(replace(source,p_old,''))<>length(p_old) THEN
    RAISE EXCEPTION 'Unexpected definition of %',p_function;
  END IF;
  EXECUTE replace(source,p_old,p_new);
END
$$;

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_combo_option(uuid,jsonb)',
  $old$AND i.ready_stock_confirmed AND i.is_available AND i.ready_stock_state='ready'
      THEN greatest(0,i.quantity-i.reserved_quantity) ELSE 0 END$old$,
  $new$THEN CASE WHEN umma_private.cafe_stock_checks_paused(p_location) THEN 1000000
        WHEN i.ready_stock_confirmed AND i.is_available AND i.ready_stock_state='ready'
        THEN greatest(0,i.quantity-i.reserved_quantity) ELSE 0 END ELSE 0 END$new$);

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_combo_offer(uuid,uuid)',
  $old$'stockManaged', true$old$,
  $new$'stockManaged', NOT umma_private.cafe_stock_checks_paused(p_location)$new$);

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_combo_offer(uuid,uuid)',
  $old$AND i.ready_stock_confirmed AND i.is_available AND i.ready_stock_state='ready'
        THEN greatest(0,i.quantity-i.reserved_quantity) ELSE 0 END$old$,
  $new$THEN CASE WHEN umma_private.cafe_stock_checks_paused(p_location) THEN 1000000
          WHEN i.ready_stock_confirmed AND i.is_available AND i.ready_stock_state='ready'
          THEN greatest(0,i.quantity-i.reserved_quantity) ELSE 0 END ELSE 0 END$new$);

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_egg_catalog(uuid,uuid)',
  $old$'available',raw.available / units.per_portion, 'stockManaged',true,$old$,
  $new$'available',least(99,raw.available / units.per_portion),
      'stockManaged',NOT umma_private.cafe_stock_checks_paused(p_location),$new$);

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_egg_catalog(uuid,uuid)',
  $old$SELECT floor(greatest(0,b.quantity_on_hand-b.quantity_reserved))::integer AS available$old$,
  $new$SELECT CASE WHEN umma_private.cafe_stock_checks_paused(p_location) THEN 22000000
      ELSE floor(greatest(0,b.quantity_on_hand-b.quantity_reserved))::integer END AS available$new$);

SELECT pg_temp.patch_cafe_stock('public.cafe_ready_catalog(uuid)',
  $old$DECLARE managed boolean; result jsonb;$old$,
  $new$DECLARE managed boolean; result jsonb;
  paused boolean := umma_private.cafe_stock_checks_paused(p_location);$new$);

SELECT pg_temp.patch_cafe_stock('public.cafe_ready_catalog(uuid)',
  $old$SELECT ready_stock_enabled INTO managed$old$,
  $new$SELECT ready_stock_enabled AND NOT paused INTO managed$new$);

SELECT pg_temp.patch_cafe_stock('public.cafe_ready_catalog(uuid)',
  $old$LEFT JOIN inventory i ON i.product_id=p.id AND i.location_id=p_location$old$,
  $new$LEFT JOIN inventory i ON i.product_id=p.id AND i.location_id=p_location AND NOT paused$new$);

SELECT pg_temp.patch_cafe_stock('public.cafe_ready_catalog(uuid)',
  $old$RETURN jsonb_build_object('ok',true,$old$,
  $new$IF paused THEN
    SELECT coalesce(jsonb_agg(value || jsonb_build_object('stockChecksPaused',true) ORDER BY position),'[]')
      INTO result FROM jsonb_array_elements(result) WITH ORDINALITY AS rows(value,position);
  END IF;
  RETURN jsonb_build_object('ok',true,'stockChecksPaused',paused,$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$v_inventory_control_enabled boolean := false;$old$,
  $new$v_inventory_control_enabled boolean := false;
  v_stock_checks_paused boolean;$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$IF v_product.sku LIKE 'UMMA-COMBO-%' THEN$old$,
  $new$v_stock_checks_paused:=umma_private.cafe_stock_checks_paused(v_location_id);
  IF v_stock_checks_paused AND NEW.preorder_batch_revision IS NOT NULL THEN
    RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: future batch';
  END IF;

  IF v_product.sku LIKE 'UMMA-COMBO-%' THEN$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$    FOR v_component IN SELECT * FROM jsonb_to_recordset(v_combo->'comboComponents')$old$,
  $new$    NEW.combo_components:=v_combo->'comboComponents';
    IF v_stock_checks_paused THEN
      NEW.ready_stock_state:=NULL;
      NEW.accounting_stock_item_id:=NULL;
      RETURN NEW;
    END IF;
    FOR v_component IN SELECT * FROM jsonb_to_recordset(v_combo->'comboComponents')$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$    END LOOP;
    NEW.combo_components:=v_combo->'comboComponents';
    NEW.ready_stock_state:='reserved';$old$,
  $new$    END LOOP;
    NEW.ready_stock_state:='reserved';$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$    NEW.ready_stock_state:='reserved';
    NEW.unit_price_vnd:=umma_private.cafe_egg_serving_price(v_product.price_vnd,v_stock_quantity::integer);
    UPDATE public.cafe_orders$old$,
  $new$    NEW.unit_price_vnd:=umma_private.cafe_egg_serving_price(v_product.price_vnd,v_stock_quantity::integer);
    IF v_stock_checks_paused THEN
      NEW.ready_stock_state:=NULL;
      NEW.accounting_stock_item_id:=NULL;
      RETURN NEW;
    END IF;
    NEW.ready_stock_state:='reserved';
    UPDATE public.cafe_orders$new$);

SELECT pg_temp.patch_cafe_stock('umma_private.cafe_reserve_extra_egg()',
  $old$IF units IS NULL THEN RETURN NEW; END IF;$old$,
  $new$IF units IS NULL OR NEW.ready_stock_state IS DISTINCT FROM 'reserved' THEN RETURN NEW; END IF;$new$);

SELECT pg_temp.patch_cafe_stock('public.reserve_cafe_inventory_for_order_item()',
  $old$  v_stock_product:=umma_private.cafe_stock_product(NEW.product_id);$old$,
  $new$  IF v_stock_checks_paused THEN
    NEW.ready_stock_state:=NULL;
    NEW.accounting_stock_item_id:=NULL;
    NEW.unit_price_vnd:=v_product.price_vnd;
    RETURN NEW;
  END IF;
  v_stock_product:=umma_private.cafe_stock_product(NEW.product_id);$new$);

UPDATE public.locations SET cafe_stock_checks_paused=true
WHERE location_type='cafe' AND is_active AND name='HALAL UMMA' AND city='Nha Trang';
