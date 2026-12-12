BEGIN;

CREATE FUNCTION umma_private.cafe_pancake_topping_choices(p_selection jsonb, p_quantity integer)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
  choices jsonb := p_selection->'pancakeToppings';
BEGIN
  IF jsonb_typeof(p_selection) IS DISTINCT FROM 'object'
     OR p_selection - 'pancakeToppings' <> '{}'::jsonb
     OR jsonb_typeof(choices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 20
     OR jsonb_array_length(choices) <> p_quantity
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(choices) AS entry(value)
       WHERE value NOT IN ('"condensed"'::jsonb, '"honey"'::jsonb, '"sour-cream"'::jsonb)
     ) THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  RETURN ARRAY(SELECT jsonb_array_elements_text(choices));
END;
$$;

DO $$
DECLARE
  anchor text := ' IF NOT EXISTS(SELECT 1 FROM cafe_combos WHERE product_id=p_product AND configuration IS NOT NULL) THEN';
  source text := pg_get_functiondef('umma_private.cafe_combo_checkout_price(uuid,uuid,integer,jsonb)'::regprocedure);
BEGIN
  IF strpos(source, anchor) = 0 THEN RAISE EXCEPTION 'Expected cafe checkout price routine'; END IF;
  EXECUTE replace(source, anchor, $patch$
 IF (p_item->'comboSelection') ? 'pancakeToppings' AND EXISTS (
   SELECT 1 FROM public.products WHERE id=p_product AND sku='UMMA-CAFE-BREAKFAST-PANCAKES'
 ) THEN
   PERFORM umma_private.cafe_pancake_topping_choices(p_item->'comboSelection',(p_item->>'quantity')::integer);
   RETURN p_regular;
 END IF;
$patch$ || anchor);
END;
$$;

CREATE FUNCTION umma_private.cafe_snapshot_pancake_toppings()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  choices text[];
  topping_ru text;
  topping_en text;
  topping_vi text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=NEW.product_id AND sku='UMMA-CAFE-BREAKFAST-PANCAKES') THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  choices := umma_private.cafe_pancake_topping_choices(NEW.combo_selection,NEW.quantity);
  SELECT string_agg(amount || ' × ' || ru, ', ' ORDER BY position),
         string_agg(amount || ' × ' || en, ', ' ORDER BY position),
         string_agg(amount || ' × ' || vi, ', ' ORDER BY position)
    INTO topping_ru,topping_en,topping_vi
  FROM (
    SELECT position,ru,en,vi,cardinality(array_positions(choices,key)) AS amount
    FROM (VALUES
      (1,'condensed','сгущёнка','condensed milk','sữa đặc'),
      (2,'honey','мёд','honey','mật ong'),
      (3,'sour-cream','сметана','sour cream','kem chua')
    ) AS toppings(position,key,ru,en,vi)
  ) chosen
  WHERE amount>0;
  NEW.product_name_ru := NEW.product_name_ru || ' · ' || topping_ru;
  NEW.product_name_en := NEW.product_name_en || ' · ' || topping_en;
  NEW.product_name_vi := NEW.product_name_vi || ' · ' || topping_vi;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION umma_private.cafe_pancake_topping_choices(jsonb,integer),
  umma_private.cafe_snapshot_pancake_toppings() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION umma_private.cafe_pancake_topping_choices(jsonb,integer) TO service_role;

CREATE TRIGGER cafe_snapshot_pancake_toppings
BEFORE INSERT ON public.cafe_order_items
FOR EACH ROW WHEN (NEW.combo_selection ? 'pancakeToppings')
EXECUTE FUNCTION umma_private.cafe_snapshot_pancake_toppings();

COMMIT;
