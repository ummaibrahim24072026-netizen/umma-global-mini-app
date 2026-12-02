ALTER TABLE public.cafe_order_items
  DROP CONSTRAINT cafe_order_items_egg_units_per_portion_check,
  ALTER COLUMN egg_units_per_portion TYPE integer,
  ADD CHECK (egg_units_per_portion >= 3);

CREATE FUNCTION umma_private.cafe_egg_extra_count(p_selection jsonb)
RETURNS integer LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE extras numeric;
BEGIN
  IF p_selection IS NULL OR p_selection='null'::jsonb THEN RETURN 0; END IF;
  IF jsonb_typeof(p_selection->'extraEggs') IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  extras:=(p_selection->>'extraEggs')::numeric;
  IF extras<1 OR extras<>trunc(extras) OR extras>214748
      OR p_selection<>jsonb_build_object('extraEggs',extras) THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  RETURN extras::integer;
END
$$;

CREATE FUNCTION umma_private.cafe_egg_serving_price(p_base integer,p_extras integer)
RETURNS integer LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
DECLARE total bigint := p_base::bigint + p_extras::bigint * 10000;
BEGIN
  IF total>2147483647 THEN RAISE EXCEPTION 'INVALID_COMBO_SELECTION'; END IF;
  RETURN total::integer;
END
$$;

DO $$
DECLARE source text;
DECLARE anchor text;
BEGIN
  SELECT pg_get_functiondef('umma_private.cafe_combo_checkout_price(uuid,uuid,integer,jsonb)'::regprocedure) INTO source;
  anchor:=$old$BEGIN
 IF NOT EXISTS(SELECT 1 FROM cafe_combos$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe price routine'; END IF;
  EXECUTE replace(source,anchor,$new$BEGIN
 IF p_item ? 'comboSelection' AND EXISTS (
   SELECT 1 FROM public.products WHERE id=p_product AND sku='UMMA-CAFE-FRIED-EGGS'
 ) THEN
   IF p_item->>'planRevision' IS NOT NULL THEN RAISE EXCEPTION 'INVALID_COMBO_SELECTION'; END IF;
   p_regular:=umma_private.cafe_egg_serving_price(p_regular,umma_private.cafe_egg_extra_count(p_item->'comboSelection'));
   IF p_item->'expectedUnitPriceVnd' IS DISTINCT FROM to_jsonb(p_regular) THEN RAISE EXCEPTION 'COMBO_PRICE_CHANGED'; END IF;
   RETURN p_regular;
 END IF;
 IF NOT EXISTS(SELECT 1 FROM cafe_combos$new$);

  SELECT pg_get_functiondef('public.reserve_cafe_inventory_for_order_item()'::regprocedure) INTO source;
  anchor:=$old$    NEW.ready_stock_state:='reserved';
    NEW.unit_price_vnd:=v_product.price_vnd;
    UPDATE public.cafe_orders$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe egg reservation'; END IF;
  EXECUTE replace(source,anchor,$new$
    IF v_product.sku='UMMA-CAFE-FRIED-EGGS' THEN
      v_stock_quantity:=umma_private.cafe_egg_extra_count(NEW.combo_selection);
      NEW.egg_units_per_portion:=NEW.egg_units_per_portion+v_stock_quantity::integer;
      IF v_stock_quantity>0 THEN
        NEW.product_name_ru:=v_product.name_ru||' · доп. яиц: '||v_stock_quantity;
        NEW.product_name_en:=v_product.name_en||' · extra eggs: '||v_stock_quantity;
        NEW.product_name_vi:=v_product.name_vi||' · thêm trứng: '||v_stock_quantity;
      END IF;
    ELSE
      v_stock_quantity:=0;
    END IF;
    NEW.ready_stock_state:='reserved';
    NEW.unit_price_vnd:=umma_private.cafe_egg_serving_price(v_product.price_vnd,v_stock_quantity::integer);
    UPDATE public.cafe_orders$new$);
END
$$;

REVOKE ALL ON FUNCTION umma_private.cafe_egg_extra_count(jsonb),
  umma_private.cafe_egg_serving_price(integer,integer) FROM PUBLIC,anon,authenticated;
