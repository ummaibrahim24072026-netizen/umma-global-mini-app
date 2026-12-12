DO $catalog$
DECLARE
  bakery_category uuid;
  baklava_id uuid;
  cafe_id uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('UMMA-CAFE-BAKLAVA-PEANUT', 0));

  SELECT category_id INTO STRICT bakery_category
  FROM public.products
  WHERE sku = 'UMMA-CAFE-COOKIE' AND product_type = 'cafe';

  SELECT id INTO STRICT cafe_id
  FROM public.locations
  WHERE name = 'HALAL UMMA' AND location_type = 'cafe' AND is_active;

  SELECT id INTO baklava_id
  FROM public.products
  WHERE sku = 'UMMA-CAFE-BAKLAVA-PEANUT' AND product_type = 'cafe';

  IF baklava_id IS NULL THEN
    INSERT INTO public.products (
      sku, category_id, name_ru, name_vi, name_en,
      description_ru, description_vi, description_en,
      product_type, price_vnd, image_url, sort_order, cafe_assortment_type
    ) VALUES (
      'UMMA-CAFE-BAKLAVA-PEANUT', bakery_category, 'Пахлава с арахисом',
      'Bánh baklava đậu phộng', 'Peanut baklava',
      'Содержит арахис. Цена за 1 штуку.',
      'Có chứa đậu phộng. Giá cho 1 miếng.',
      'Contains peanuts. Price per piece.',
      'cafe', 25000,
      'https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/assets/cafe/baklava-white-roll.webp',
      20, 'permanent'
    ) RETURNING id INTO baklava_id;
  END IF;

  INSERT INTO umma_private.cafe_sale_settings (location_id, product_id)
  VALUES (cafe_id, baklava_id)
  ON CONFLICT (location_id, product_id) DO NOTHING;
END;
$catalog$;
