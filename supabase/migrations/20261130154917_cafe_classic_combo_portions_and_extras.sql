BEGIN;

DO $functions$
DECLARE source text;
BEGIN
  SELECT pg_get_functiondef('umma_private.cafe_combo_checked_configuration(jsonb)'::regprocedure) INTO source;
  IF strpos(source, $old$'^[1-9][0-9]{0,6}$'$old$) = 0
     OR strpos(source, $old$p_config->'fixed'||p_config->'extras'$old$) = 0 THEN
    RAISE EXCEPTION 'Unexpected Cafe combo configuration validator';
  END IF;
  source := replace(source, $old$p_config->'fixed'||p_config->'extras'$old$,
    $new$(p_config->'fixed') || (p_config->'extras')$new$);
  source := replace(source, $old$o->>'referenceVnd','') !~ '^[1-9][0-9]{0,6}$'$old$,
    $new$o->>'referenceVnd','') !~ '^(0|[1-9][0-9]{0,6})$'$new$);
  source := replace(source, $old$OR coalesce(o->>'maxQuantity','1')$old$,
    $new$OR (o ? 'repeatable' AND jsonb_typeof(o->'repeatable') <> 'boolean')
      OR coalesce(o->>'maxQuantity','1')$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('umma_private.cafe_combo_quote(jsonb,jsonb)'::regprocedure) INTO source;
  IF strpos(source, $old$extras integer:=0$old$) = 0
     OR strpos(source, $old$IF n>coalesce((o->>'maxQuantity')::integer,1)$old$) = 0
     OR strpos(source, $old$FOR g IN SELECT value FROM jsonb_array_elements(p_config->'groups') LOOP$old$) = 0 THEN
    RAISE EXCEPTION 'Unexpected Cafe combo pricing function';
  END IF;
  source := replace(source, 'extras integer:=0', 'extras bigint:=0');
  source := replace(source, $old$'^[1-9][0-9]?$'$old$, $new$'^[1-9][0-9]{0,7}$'$new$);
  source := replace(source, $old$IF n>coalesce((o->>'maxQuantity')::integer,1)$old$,
    $new$IF o->'repeatable' IS DISTINCT FROM 'true'::jsonb
      AND n>coalesce((o->>'maxQuantity')::integer,1)$new$);
  source := replace(source, $old$extras:=extras+(o->>'surchargeVnd')::integer*n;$old$,
    $new$extras:=extras+(o->>'surchargeVnd')::bigint*n;
   IF subtotal+extras>100000000 THEN RETURN NULL; END IF;$new$);
  source := replace(source, $old$FOR g IN SELECT value FROM jsonb_array_elements(p_config->'groups') LOOP$old$,
    $new$-- Accept the old sauce choice in saved Classic combo carts. Both sauces now come with the set.
 IF p_config->'legacySauceChoice'='true'::jsonb
    AND p_selection->'choices'->>'sauce' IN ('adjika','garlic')
    AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(p_config->'groups') grp(value) WHERE grp.value->>'id'='sauce') THEN
   p_selection:=p_selection #- '{choices,sauce}';
 END IF;
 FOR g IN SELECT value FROM jsonb_array_elements(p_config->'groups') LOOP$new$);
  EXECUTE source;
END $functions$;

DO $classic$
DECLARE
  combo record;
  shurpa jsonb;
  adjika jsonb;
  sour_cream jsonb;
  fixed_options jsonb;
  groups jsonb;
  extras jsonb;
  kulcha_labels constant jsonb := '{"ru":"Кульча","en":"Kulcha","vi":"Bánh mì Kulcha"}';
  sour_cream_labels constant jsonb := '{"ru":"Сметанный соус к мантам","en":"Sour cream sauce for manti","vi":"Sốt kem chua ăn kèm bánh manti"}';
  extra_cream_labels constant jsonb := '{"ru":"Сметанный соус","en":"Sour cream sauce","vi":"Sốt kem chua"}';
BEGIN
  FOR combo IN
    SELECT c.product_id, c.configuration
    FROM public.cafe_combos c
    JOIN public.products p ON p.id = c.product_id
    WHERE p.sku LIKE 'UMMA-COMBO-%' AND p.name_ru = 'COMBO №1 — Классическое'
      AND c.configuration->>'draftNumber' = '1'
    FOR UPDATE OF c,p
  LOOP
    SELECT jsonb_build_object('id','shurpa','productId',p.id,'unit','g','amount',650,
      'portions',1,'referenceVnd',90000,'surchargeVnd',0)
    INTO STRICT shurpa FROM public.products p
    WHERE p.sku='UMMA-CAFE-SHURPA' AND p.product_type='cafe' AND p.is_active;

    SELECT jsonb_build_object('id','adjika','productId',p.id,'unit','pcs','amount',1,
      'portions',1,'referenceVnd',10000,'surchargeVnd',0)
    INTO STRICT adjika FROM public.products p
    WHERE p.sku='UMMA-CAFE-ADJIKA' AND p.product_type='cafe' AND p.is_active;

    -- White sauce is bundled with the manti price. Its inventory is still reserved separately.
    SELECT jsonb_build_object('id','sour-cream','productId',p.id,'unit','pcs','amount',1,
      'portions',1,'referenceVnd',0,'surchargeVnd',0,'labels',sour_cream_labels,'hidePhoto',true)
    INTO STRICT sour_cream FROM public.products p
    WHERE p.sku='UMMA-CAFE-GARLIC-SAUCE' AND p.product_type='cafe' AND p.is_active;

    SELECT jsonb_agg(CASE value->>'id'
      WHEN 'bread' THEN value || jsonb_build_object('amount',150,'portions',.682,'labels',kulcha_labels)
      ELSE value END ORDER BY ord)
    INTO fixed_options
    FROM jsonb_array_elements(combo.configuration->'fixed') WITH ORDINALITY item(value,ord)
    WHERE value->>'id' NOT IN ('shurpa','adjika','sour-cream');

    SELECT jsonb_agg(CASE WHEN value->>'kind'='drink' THEN value || jsonb_build_object(
      'defaultId','ayran-500','options',(SELECT jsonb_agg(opt || '{"surchargeVnd":0}'::jsonb ORDER BY opt_ord)
        FROM jsonb_array_elements(value->'options') WITH ORDINALITY drink(opt,opt_ord)
        WHERE opt->>'id' IN ('ayran-500','herbs-500','compote-500')))
      ELSE value END ORDER BY ord)
    INTO groups
    FROM jsonb_array_elements(combo.configuration->'groups') WITH ORDINALITY item(value,ord)
    WHERE value->>'id' <> 'sauce';

    SELECT jsonb_agg(CASE
      WHEN value->>'id'='extra-garlic' THEN (value-'exclusiveGroup'-'maxQuantity') ||
        jsonb_build_object('labels',extra_cream_labels,'repeatable',true,'hidePhoto',true)
      WHEN value->>'id' IN ('extra-adjika','extra-ayran-500','extra-compote-500','extra-herbs-500') THEN
        (value-'exclusiveGroup'-'maxQuantity') || '{"repeatable":true}'::jsonb
      WHEN value->>'id'='extra-bread-100' THEN value ||
        jsonb_build_object('amount',150,'portions',.682,'labels',kulcha_labels)
      ELSE value END ORDER BY ord)
    INTO extras
    FROM jsonb_array_elements(combo.configuration->'extras') WITH ORDINALITY item(value,ord)
    WHERE value->>'id' NOT IN ('extra-ayran-300','extra-compote-300','extra-herbs-300');

    UPDATE public.cafe_combos SET configuration=umma_private.cafe_combo_checked_configuration(
      combo.configuration || jsonb_build_object(
        'mode','fixed','discount',6.90,'legacySauceChoice',true,
        'fixed',jsonb_build_array(shurpa) || fixed_options || jsonb_build_array(sour_cream,adjika),
        'groups',groups,'extras',extras))
    WHERE product_id=combo.product_id;

    UPDATE public.products SET price_vnd=270000, updated_at=now()
    WHERE id=combo.product_id AND price_vnd IS DISTINCT FROM 270000;
  END LOOP;
END $classic$;

COMMIT;
