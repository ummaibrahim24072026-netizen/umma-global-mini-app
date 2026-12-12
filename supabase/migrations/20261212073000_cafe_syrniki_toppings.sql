BEGIN;

-- Keep the existing selection payload compatible with saved pancake carts.
DO $$
DECLARE
  routine regprocedure;
  source text;
  pancake_only constant text := 'sku=''UMMA-CAFE-BREAKFAST-PANCAKES''';
  breakfast_dishes constant text :=
    'sku IN (''UMMA-CAFE-BREAKFAST-PANCAKES'', ''UMMA-CAFE-BREAKFAST-SYRNIKI'')';
BEGIN
  FOREACH routine IN ARRAY ARRAY[
    'umma_private.cafe_combo_checkout_price(uuid,uuid,integer,jsonb)'::regprocedure,
    'umma_private.cafe_snapshot_pancake_toppings()'::regprocedure
  ] LOOP
    source := pg_get_functiondef(routine);
    IF strpos(source, 'UMMA-CAFE-BREAKFAST-SYRNIKI') > 0 THEN
      CONTINUE;
    END IF;
    IF strpos(source, pancake_only) = 0 THEN
      RAISE EXCEPTION 'Missing breakfast SKU check in %', routine;
    END IF;
    EXECUTE replace(source, pancake_only, breakfast_dishes);
  END LOOP;
END;
$$;

UPDATE public.products
SET name_ru = 'Сырники (3 шт.)',
    name_en = 'Syrniki (3 pcs.)',
    name_vi = 'Bánh phô mai tươi syrniki (3 chiếc)',
    description_ru = 'Одна добавка входит в цену: сгущёнка, мёд или сметана.',
    description_en = 'One topping is included: sweetened condensed milk, honey or sour cream.',
    description_vi = 'Giá đã gồm một món ăn kèm tự chọn: sữa đặc, mật ong hoặc kem chua.',
    image_url = 'https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/logo/assets/menu/breakfast-syrniki-three-toppings.webp',
    cafe_assortment_type = 'permanent',
    updated_at = now()
WHERE product_type = 'cafe' AND sku = 'UMMA-CAFE-BREAKFAST-SYRNIKI';

COMMIT;
