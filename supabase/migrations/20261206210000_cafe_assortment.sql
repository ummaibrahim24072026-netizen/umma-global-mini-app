BEGIN;

CREATE TABLE umma_private.cafe_assortment_release (
 enabled boolean PRIMARY KEY CHECK (enabled),
 active boolean NOT NULL DEFAULT false
);
INSERT INTO umma_private.cafe_assortment_release VALUES (true,false);
ALTER TABLE umma_private.cafe_assortment_release ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_assortment_release FROM PUBLIC,anon,authenticated;
CREATE FUNCTION umma_private.cafe_assortment_live()
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT active FROM umma_private.cafe_assortment_release WHERE enabled
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_assortment_live() FROM PUBLIC,anon,authenticated;

ALTER TABLE public.products ADD COLUMN cafe_assortment_type text
 CHECK (cafe_assortment_type IN ('permanent','special','request_only'));

CREATE TABLE umma_private.cafe_sale_settings (
 location_id uuid NOT NULL REFERENCES public.locations(id),
 product_id uuid NOT NULL REFERENCES public.products(id),
 selling boolean NOT NULL DEFAULT true,
 hidden boolean NOT NULL DEFAULT false,
 allow_wait boolean NOT NULL DEFAULT false,
 allow_request boolean NOT NULL DEFAULT false,
 min_portions integer CHECK (min_portions BETWEEN 1 AND 20),
 lead_minutes integer CHECK (lead_minutes BETWEEN 0 AND 43200),
 revision integer NOT NULL DEFAULT 0,
 PRIMARY KEY (location_id, product_id)
);
ALTER TABLE umma_private.cafe_sale_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_sale_settings FROM PUBLIC, anon, authenticated;

-- The public API serves only the fields needed to render a card. Staff and order
-- routines read the same effective sale state, independent of inventory counts.
CREATE FUNCTION umma_private.cafe_sale_enabled(p_location uuid, p_product uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT coalesce((
  SELECT NOT umma_private.cafe_assortment_live()
    OR p.cafe_assortment_type IS DISTINCT FROM 'request_only'
       AND coalesce(s.selling AND NOT s.hidden, true)
  FROM public.products p
  LEFT JOIN umma_private.cafe_sale_settings s
    ON s.product_id=p.id AND s.location_id=p_location
  WHERE p.id=p_product AND p.is_active
 ), false)
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_sale_enabled(uuid,uuid) FROM PUBLIC, anon, authenticated;

-- Existing reservation and combo routines stay authoritative for pricing and stock.
-- Abort the whole migration on schema/code drift.
CREATE FUNCTION pg_temp.cafe_assortment_patch(p_function regprocedure, p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE source text := pg_get_functiondef(p_function);
BEGIN
 IF length(source)-length(replace(source,p_old,''))<>length(p_old) THEN
  RAISE EXCEPTION 'Unexpected definition of %',p_function;
 END IF;
 EXECUTE replace(source,p_old,p_new);
END
$$;

SELECT pg_temp.cafe_assortment_patch('umma_private.cafe_combo_option(uuid,jsonb)',
  'WHEN p.is_active AND NOT p.catalog_preview AND p.price_vnd>0',
  'WHEN p.is_active AND NOT p.catalog_preview AND p.price_vnd>0
    AND umma_private.cafe_sale_enabled(p_location,p.id)');
SELECT pg_temp.cafe_assortment_patch('umma_private.cafe_combo_offer(uuid,uuid)',
  'WHEN d.is_active AND NOT d.catalog_preview AND d.price_vnd>0',
  'WHEN d.is_active AND NOT d.catalog_preview AND d.price_vnd>0
    AND umma_private.cafe_sale_enabled(p_location,d.id)');
SELECT pg_temp.cafe_assortment_patch('umma_private.cafe_combo_offer(uuid,uuid)',
  'AND p.price_vnd>0 AND',
  'AND p.price_vnd>0 AND umma_private.cafe_sale_enabled(p_location,p.id) AND');
SELECT pg_temp.cafe_assortment_patch('public.reserve_cafe_inventory_for_order_item()',
  'IF v_product.catalog_preview OR v_product.price_vnd IS NULL',
  $code$IF umma_private.cafe_assortment_live() THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('cafe-assortment:'||v_location_id::text,0));
  END IF;
  IF NOT umma_private.cafe_sale_enabled(v_location_id,NEW.product_id) THEN
    RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: %',v_product.name_ru;
  END IF;
  IF v_product.catalog_preview OR v_product.price_vnd IS NULL$code$);

-- Stable SKU matching found in the active production catalog. Archived rows are
-- never reactivated. Multiple SKUs represent portions or variants of one dish.
WITH classification(kind, sku_list) AS (
 VALUES
 ('permanent',ARRAY[
  'SHURPA','MANTI','MANTI-PIECE','MANTI-LAMB','MANTI-LAMB-PIECE',
  'PLOV','PLOV-HALF','FLATBREAD','SAMSA-CHICKEN','SAMSA-BEEF','SAMSA','CHEBUREK-LAMB',
  'SALAD','AYRAN-HERBS-500','AYRAN-500','TURKISH-AYRAN-1200','AYRAN-HERBS-1200',
  'DAMLAMA-MEAT','FRIED-EGGS','FRIED-EGGS-EXTRA','KULCHA','BAKLAVA-WALNUT','BAKLAVA-ALMOND',
  'COOKIE','CHEESE-KHACHAPURI','SAUCE-SOUR-CREAM','GARLIC-SAUCE','ADJIKA','BLACKBERRY-COMPOTE-500',
  'BREAKFAST-TVOROG-HONEY','BREAKFAST-PANCAKES','GREEN-TEA-900','BLACK-TEA-LEMON-900',
  'SAUCE-HONEY','SAUCE-CONDENSED-MILK','CRUNCHY-SALAD','GRILLED-CHICKEN-WINGS','VINAIGRETTE']),
 ('special',ARRAY[
  'DAMLAMA-VEG','MANTI-PUMPKIN','MANTI-PUMPKIN-PIECE','SAMSA-PUMPKIN','CHICKEN-LEG-SALAD',
  'BORSCHT','OLIVIER','BREAKFAST-MENEMEN','BREAKFAST-OATMEAL','BREAKFAST-BUCKWHEAT-PORRIDGE',
  'BREAKFAST-SYRNIKI','BREAKFAST-KULCHA-MOZZARELLA','BREAKFAST-DRANIKI','BUCKWHEAT-PILAF-CHICKEN',
  'SPAGHETTI-PILAF-CHICKEN','UGRO-NOODLE-SOUP','STEWED-FLATBREAD-VEGETABLES','CROISSANT',
  'DESSERT-PLOMBIR','DESSERT-HONEY','DESSERT-RED-VELVET','DESSERT-CHOCOLATE','DESSERT-NAPOLEON'])
)
UPDATE public.products p SET cafe_assortment_type=c.kind
FROM classification c
WHERE p.product_type='cafe' AND p.is_active AND p.sku=ANY(
 SELECT 'UMMA-CAFE-'||sku FROM unnest(c.sku_list) AS entries(sku)
);

-- Keep the original catalog metadata for an exact rollback.
CREATE TABLE umma_private.cafe_assortment_renames (
 product_id uuid PRIMARY KEY REFERENCES public.products(id),
 original_ru text NOT NULL, original_en text NOT NULL, original_vi text NOT NULL, original_image text,
 updated_ru text NOT NULL, updated_en text NOT NULL, updated_vi text NOT NULL, updated_image text
);
ALTER TABLE umma_private.cafe_assortment_renames ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_assortment_renames FROM PUBLIC,anon,authenticated;
INSERT INTO umma_private.cafe_assortment_renames
SELECT id,name_ru,name_en,name_vi,image_url,'Половина лепёшки','Half Flatbread','Nửa bánh mì dẹt UMMA',
 'https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/logo/assets/menu/half-flatbread.webp'
FROM public.products WHERE product_type='cafe' AND is_active AND sku='UMMA-CAFE-KULCHA' AND price_vnd=15000
UNION ALL
SELECT id,name_ru,name_en,name_vi,image_url,'Горячая половина лепёшки с моцареллой и томатом',
 'Hot Half Flatbread with Mozzarella and Tomato','Nửa bánh mì dẹt nóng với mozzarella và cà chua',image_url
FROM public.products WHERE product_type='cafe' AND is_active AND sku='UMMA-CAFE-BREAKFAST-KULCHA-MOZZARELLA';

INSERT INTO public.products (category_id,name_ru,name_en,name_vi,description_ru,description_en,description_vi,
 product_type,sku,sort_order,is_active,catalog_preview,cafe_assortment_type,image_url)
SELECT c.id,'Куртоб','Qurutob','Qurutob – Món ăn truyền thống Tajikistan',
 'Традиционное таджикское блюдо с лепёшкой, кисломолочной заправкой, свежими овощами и зеленью.',
 'A traditional Tajik dish of flatbread with cultured dairy dressing, fresh vegetables and herbs.',
 'Món ăn truyền thống Tajikistan gồm bánh mì dẹt, sốt sữa lên men, rau củ tươi và rau thơm.',
 'cafe','UMMA-CAFE-QURUTOB',
 coalesce((SELECT max(sort_order)+1 FROM public.products WHERE category_id=c.id),0),
 false,true,'request_only',
 'https://ummaibrahim24072026-netizen.github.io/umma-global-mini-app/logo/assets/menu/qurutob.webp'
FROM public.categories c
JOIN public.products p ON p.category_id=c.id AND p.sku='UMMA-CAFE-DAMLAMA-MEAT' AND p.is_active
WHERE (SELECT count(*) FROM public.products
       WHERE sku='UMMA-CAFE-DAMLAMA-MEAT' AND is_active)=1
 AND NOT EXISTS (
 SELECT 1 FROM public.products
 WHERE sku='UMMA-CAFE-QURUTOB' OR (product_type='cafe' AND lower(name_ru) IN ('куртоб','курутоб'))
);

INSERT INTO umma_private.cafe_sale_settings (location_id,product_id,selling,allow_wait,allow_request)
SELECT l.id,p.id,
 p.cafe_assortment_type<>'request_only' AND NOT p.catalog_preview
   AND coalesce(i.is_available AND i.ready_stock_state<>'paused',true),
 p.cafe_assortment_type='special' AND NOT p.catalog_preview,
 p.cafe_assortment_type='request_only'
FROM public.locations l
CROSS JOIN public.products p
LEFT JOIN public.inventory i ON i.product_id=p.id AND i.location_id=l.id
WHERE l.is_active AND l.location_type IN ('cafe','restaurant')
 AND p.product_type='cafe' AND p.cafe_assortment_type IS NOT NULL
 AND (p.is_active OR (p.sku='UMMA-CAFE-QURUTOB' AND p.cafe_assortment_type='request_only'));

-- Operator-owned switch. Turn off before reverting the static frontend or
-- Edge Functions. Linked orders and payment events finish on the existing rails.
CREATE FUNCTION umma_private.cafe_assortment_release_set(p_active boolean)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 UPDATE umma_private.cafe_assortment_release SET active=p_active WHERE enabled;
 UPDATE public.products p SET
  name_ru=CASE WHEN p_active THEN r.updated_ru ELSE r.original_ru END,
  name_en=CASE WHEN p_active THEN r.updated_en ELSE r.original_en END,
  name_vi=CASE WHEN p_active THEN r.updated_vi ELSE r.original_vi END,
  image_url=CASE WHEN p_active THEN r.updated_image ELSE r.original_image END
 FROM umma_private.cafe_assortment_renames r WHERE p.id=r.product_id
 AND (p.name_ru,p.name_en,p.name_vi,p.image_url) IS NOT DISTINCT FROM
   (CASE WHEN p_active THEN r.original_ru ELSE r.updated_ru END,
    CASE WHEN p_active THEN r.original_en ELSE r.updated_en END,
    CASE WHEN p_active THEN r.original_vi ELSE r.updated_vi END,
    CASE WHEN p_active THEN r.original_image ELSE r.updated_image END);
 UPDATE public.products SET is_active=p_active
 WHERE product_type='cafe' AND sku='UMMA-CAFE-QURUTOB' AND cafe_assortment_type='request_only'
 AND EXISTS (SELECT 1 FROM umma_private.cafe_sale_settings s WHERE s.product_id=products.id);
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_assortment_release_set(boolean) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.cafe_assortment_catalog(p_location uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
  'id',p.id,'sku',p.sku,'kind',p.cafe_assortment_type,'selling',s.selling,'hidden',s.hidden,
  'allowWait',s.allow_wait,'allowRequest',s.allow_request,
  'minPortions',s.min_portions,'leadMinutes',s.lead_minutes
 ) ORDER BY p.sort_order,p.id),'[]'::jsonb)
 FROM umma_private.cafe_sale_settings s JOIN public.products p ON p.id=s.product_id
 WHERE umma_private.cafe_assortment_live() AND p.is_active AND s.location_id=p_location
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_catalog(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_catalog(uuid) TO service_role;

CREATE FUNCTION umma_private.cafe_assortment_ready_rows(p_location uuid, p_rows jsonb)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT coalesce(jsonb_agg(item ORDER BY position, item->>'id'),'[]'::jsonb)
 FROM (
  SELECT r.position,r.item ||
    CASE WHEN a IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('assortment',a,'sku',a->>'sku') END ||
    CASE WHEN a->>'selling'='false' OR a->>'kind'='request_only'
      THEN '{"available":0,"plannedAvailable":0,"planRevision":null,"stockManaged":true}'::jsonb
      ELSE '{}'::jsonb END AS item
  FROM jsonb_array_elements(p_rows) WITH ORDINALITY r(item,position)
  LEFT JOIN jsonb_array_elements(public.cafe_assortment_catalog(p_location)) a
    ON a->>'id'=r.item->>'id'
  WHERE a IS NULL OR a->>'hidden'='false'
    AND (a->>'kind'<>'permanent' OR a->>'selling'='true')
  UNION ALL
  SELECT NULL, jsonb_build_object(
    'id',p.id,'sku',p.sku,'name_ru',p.name_ru,'name_en',p.name_en,'name_vi',p.name_vi,
    'description_ru',p.description_ru,'description_en',p.description_en,'description_vi',p.description_vi,
    'image_url',p.image_url,'catalog_preview',true,'available',0,'stockManaged',true,'assortment',a
  )
  FROM jsonb_array_elements(public.cafe_assortment_catalog(p_location)) a
  JOIN public.products p ON p.id=(a->>'id')::uuid
  WHERE p.catalog_preview AND a->>'kind' IN ('special','request_only') AND a->>'hidden'='false'
 ) rows
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_assortment_ready_rows(uuid,jsonb) FROM PUBLIC,anon,authenticated;

SELECT pg_temp.cafe_assortment_patch('public.cafe_ready_catalog(uuid)',
  $old$'products',result);$old$,
  $new$'products',umma_private.cafe_assortment_ready_rows(p_location,result));$new$);

CREATE TABLE umma_private.cafe_dish_waits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 location_id uuid NOT NULL,
 product_id uuid NOT NULL,
 client_key text NOT NULL CHECK (length(client_key)<=80),
 actor_id bigint,
 created_at timestamptz NOT NULL DEFAULT now(),
 cancelled_at timestamptz,
 notified_at timestamptz,
 read_at timestamptz,
 push_delivered_at timestamptz,
 conversion_order_id uuid REFERENCES public.cafe_orders(id) ON DELETE SET NULL,
 FOREIGN KEY(location_id,product_id) REFERENCES umma_private.cafe_sale_settings(location_id,product_id)
);
CREATE UNIQUE INDEX cafe_dish_waits_active ON umma_private.cafe_dish_waits(location_id,product_id,client_key)
 WHERE cancelled_at IS NULL AND notified_at IS NULL;
CREATE INDEX cafe_dish_waits_client ON umma_private.cafe_dish_waits(client_key,created_at DESC);

CREATE TABLE umma_private.cafe_special_requests (
 id uuid PRIMARY KEY,
 location_id uuid NOT NULL,
 product_id uuid NOT NULL,
 client_key text NOT NULL CHECK (length(client_key)<=80),
 quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 20),
 requested_at timestamptz NOT NULL,
 offered_at timestamptz,
 offer_amount_vnd integer CHECK (offer_amount_vnd>0),
 fulfillment text NOT NULL CHECK (fulfillment IN ('dine_in','pickup','delivery')),
 comment text NOT NULL DEFAULT '' CHECK (length(comment)<=500),
 decision_note text NOT NULL DEFAULT '' CHECK (length(decision_note)<=500),
 state text NOT NULL DEFAULT 'pending' CHECK (state IN (
   'pending','proposed','confirmed','awaiting_payment','paid','scheduled','preparing','ready','completed','rejected','cancelled'
 )),
 revision integer NOT NULL DEFAULT 0,
 order_id uuid UNIQUE REFERENCES public.cafe_orders(id) ON DELETE SET NULL,
 handled_by bigint REFERENCES public.telegram_users(telegram_id),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(location_id,product_id) REFERENCES umma_private.cafe_sale_settings(location_id,product_id)
);
CREATE INDEX cafe_special_requests_client ON umma_private.cafe_special_requests(client_key,updated_at DESC);
CREATE INDEX cafe_special_requests_location ON umma_private.cafe_special_requests(location_id,state,created_at DESC);

CREATE TABLE umma_private.cafe_assortment_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 client_key text NOT NULL,
 request_id uuid NOT NULL REFERENCES umma_private.cafe_special_requests(id),
 state text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 read_at timestamptz
);
CREATE INDEX cafe_assortment_messages_client ON umma_private.cafe_assortment_messages(client_key,created_at DESC);

ALTER TABLE umma_private.cafe_dish_waits ENABLE ROW LEVEL SECURITY;
ALTER TABLE umma_private.cafe_special_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE umma_private.cafe_assortment_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_dish_waits,umma_private.cafe_special_requests,
 umma_private.cafe_assortment_messages FROM PUBLIC,anon,authenticated;

CREATE FUNCTION umma_private.cafe_dish_card(p_product uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT jsonb_build_object('name_ru',name_ru,'name_en',name_en,'name_vi',name_vi,'image_url',image_url)
 FROM public.products WHERE id=p_product
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_dish_card(uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION umma_private.cafe_assortment_staff_role(p_actor bigint,p_location uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT CASE WHEN u.role='super_admin' THEN 'owner'
   ELSE (SELECT s.staff_role FROM public.cafe_staff s
    WHERE s.telegram_id=u.telegram_id AND s.location_id=p_location AND s.is_active
      AND s.staff_role IN ('manager','kitchen','cashier')
    ORDER BY array_position(ARRAY['manager','kitchen','cashier'],s.staff_role) LIMIT 1) END
 FROM public.telegram_users u JOIN public.locations l ON l.id=p_location
 WHERE u.telegram_id=p_actor AND u.is_active AND l.is_active
   AND l.location_type IN ('cafe','restaurant') AND u.role IN ('super_admin','admin','employee')
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_assortment_staff_role(bigint,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION umma_private.cafe_dish_ready_for_alert(p_location uuid,p_product uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
 SELECT umma_private.cafe_sale_enabled(p_location,p_product)
  AND EXISTS (
   SELECT 1 FROM public.products p JOIN public.locations l ON l.id=p_location AND l.is_active
   WHERE p.id=p_product AND NOT p.catalog_preview AND p.price_vnd>0 AND (
    l.cafe_stock_checks_paused OR NOT l.ready_stock_enabled OR EXISTS (
     SELECT 1 FROM public.inventory i WHERE i.location_id=l.id
      AND i.product_id=umma_private.cafe_stock_product(p.id)
      AND i.ready_stock_confirmed AND i.is_available AND i.ready_stock_state='ready'
      AND i.quantity-i.reserved_quantity>=umma_private.cafe_stock_factor(p.id)
    )
   )
  )
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_dish_ready_for_alert(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.cafe_assortment_customer(
 p_client text,p_actor bigint,p_action text,p_location uuid,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 product uuid := nullif(p_data->>'productId','')::uuid;
 request_id uuid := nullif(p_data->>'requestId','')::uuid;
 setting umma_private.cafe_sale_settings;
 request_row umma_private.cafe_special_requests;
 requested timestamptz;
 amount integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_client IS NULL OR
   (p_client !~ '^(web:[a-f0-9]{64}|tg:[1-9][0-9]{0,17})$'
   AND NOT (p_action='request' AND p_client ~ '^counter:[a-f0-9]{64}$'))
  THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 IF p_action='customerList' THEN
  RETURN jsonb_build_object('ok',true,
   'waits',coalesce((SELECT jsonb_agg(row.value) FROM (
    SELECT jsonb_build_object('id',w.id,'productId',w.product_id,'notifiedAt',w.notified_at,
       'readAt',w.read_at,'product',umma_private.cafe_dish_card(w.product_id)) AS value
    FROM umma_private.cafe_dish_waits w WHERE w.client_key=p_client
      AND w.location_id=p_location AND w.cancelled_at IS NULL
    ORDER BY w.created_at DESC LIMIT 100
   ) row),'[]'::jsonb),
   'requests',coalesce((SELECT jsonb_agg(row.value) FROM (
    SELECT to_jsonb(r)-'client_key'-'handled_by' ||
       jsonb_build_object('product',umma_private.cafe_dish_card(r.product_id)) AS value
    FROM umma_private.cafe_special_requests r WHERE r.client_key=p_client AND r.location_id=p_location
    ORDER BY r.updated_at DESC LIMIT 50
   ) row),'[]'::jsonb),
   'unread', (SELECT count(*) FROM umma_private.cafe_assortment_messages m
    JOIN umma_private.cafe_special_requests r ON r.id=m.request_id
    WHERE m.client_key=p_client AND r.location_id=p_location AND m.read_at IS NULL));
 END IF;
 IF p_action='readUpdates' THEN
  UPDATE umma_private.cafe_dish_waits SET read_at=now()
   WHERE client_key=p_client AND location_id=p_location AND notified_at IS NOT NULL AND read_at IS NULL;
  UPDATE umma_private.cafe_assortment_messages m SET read_at=now()
   FROM umma_private.cafe_special_requests r
   WHERE r.id=m.request_id AND r.location_id=p_location AND m.client_key=p_client AND m.read_at IS NULL;
  RETURN '{"ok":true}'::jsonb;
 END IF;
 IF NOT umma_private.cafe_assortment_live() THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
 IF p_action IN ('wait','unwait','request') THEN
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('cafe-assortment:'||p_location::text,0));
  PERFORM pg_advisory_xact_lock(hashtextextended('cafe-assortment-client:'||p_client,0));
  SELECT s.* INTO setting FROM umma_private.cafe_sale_settings s
   JOIN public.products p ON p.id=s.product_id AND p.is_active
   JOIN public.locations l ON l.id=s.location_id AND l.is_active
   WHERE s.location_id=p_location AND s.product_id=product;
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
  IF p_action='wait' THEN
   IF setting.hidden OR NOT setting.allow_wait OR umma_private.cafe_dish_ready_for_alert(p_location,product) THEN
    RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE';
   END IF;
   INSERT INTO umma_private.cafe_dish_waits(location_id,product_id,client_key,actor_id)
    VALUES(p_location,product,p_client,p_actor) ON CONFLICT DO NOTHING;
  ELSIF p_action='unwait' THEN
   UPDATE umma_private.cafe_dish_waits SET cancelled_at=now()
    WHERE client_key=p_client AND location_id=p_location AND product_id=product
      AND notified_at IS NULL AND cancelled_at IS NULL;
  ELSE
   SELECT * INTO request_row FROM umma_private.cafe_special_requests WHERE id=request_id;
   IF FOUND THEN
    IF request_row.client_key<>p_client OR request_row.location_id<>p_location
      OR request_row.product_id<>product THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
    RETURN jsonb_build_object('ok',true,'id',request_id);
   END IF;
   requested := (p_data->>'requestedAt')::timestamptz;
   amount := (p_data->>'quantity')::integer;
   IF setting.hidden OR NOT setting.allow_request THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
   IF requested IS NULL OR requested<=now() OR requested<now()+make_interval(mins=>coalesce(setting.lead_minutes,0))
     OR requested>now()+interval '180 days' OR amount IS NULL OR amount NOT BETWEEN coalesce(setting.min_portions,1) AND 20
     OR request_id IS NULL THEN RAISE EXCEPTION 'ASSORTMENT_INVALID_REQUEST'; END IF;
   IF (SELECT count(*) FROM umma_private.cafe_special_requests WHERE client_key=p_client
      AND created_at>now()-interval '1 hour')>=8 THEN RAISE EXCEPTION 'ASSORTMENT_RATE'; END IF;
   INSERT INTO umma_private.cafe_special_requests(id,location_id,product_id,client_key,
       quantity,requested_at,fulfillment,comment)
    VALUES(request_id,p_location,product,p_client,amount,requested,
       p_data->>'fulfillment',coalesce(trim(p_data->>'comment'),''));
   RETURN jsonb_build_object('ok',true,'id',request_id);
  END IF;
  RETURN '{"ok":true}'::jsonb;
 END IF;
 SELECT * INTO request_row FROM umma_private.cafe_special_requests
  WHERE id=request_id AND client_key=p_client AND location_id=p_location FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 IF (p_data->>'revision')::integer IS DISTINCT FROM request_row.revision THEN
  RAISE EXCEPTION 'ASSORTMENT_CONFLICT';
 END IF;
 IF p_action='cancelRequest' AND request_row.state IN ('pending','proposed','confirmed') THEN
  UPDATE umma_private.cafe_special_requests SET state='cancelled', updated_at=now(), revision=revision+1
   WHERE id=request_id;
 ELSIF p_action='acceptOffer' AND request_row.state='proposed' AND request_row.offered_at>now() THEN
  UPDATE umma_private.cafe_special_requests SET state='confirmed', updated_at=now(), revision=revision+1
   WHERE id=request_id;
 ELSE
  RAISE EXCEPTION 'ASSORTMENT_CONFLICT';
 END IF;
 RETURN '{"ok":true}'::jsonb;
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_customer(text,bigint,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_customer(text,bigint,text,uuid,jsonb) TO service_role;

-- Reuse the delivery worker, VAPID keys, retry state, and expiry used by order alerts.
ALTER TABLE umma_private.cafe_push_subscriptions
 ALTER COLUMN order_id DROP NOT NULL,
 ADD COLUMN assortment_client_key text,
 ADD CONSTRAINT cafe_push_subscription_scope CHECK (
  (order_id IS NULL) <> (assortment_client_key IS NULL)
 ),
 ADD UNIQUE (assortment_client_key,endpoint);
ALTER TABLE umma_private.cafe_push_jobs ADD COLUMN dish_wait_id uuid
 REFERENCES umma_private.cafe_dish_waits(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX cafe_dish_wait_push_once ON umma_private.cafe_push_jobs(dish_wait_id,subscription_id)
 WHERE dish_wait_id IS NOT NULL;

CREATE FUNCTION public.cafe_assortment_push_subscribe(p_client text,p_subscription jsonb,p_language text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_client IS NULL OR
  p_client !~ '^(web:[a-f0-9]{64}|tg:[1-9][0-9]{0,17})$' THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('cafe-assortment-client:'||p_client,0));
 IF (SELECT count(*) FROM umma_private.cafe_push_subscriptions
     WHERE assortment_client_key=p_client AND expires_at>now())>=5
   AND NOT EXISTS (SELECT 1 FROM umma_private.cafe_push_subscriptions
     WHERE assortment_client_key=p_client AND endpoint=p_subscription->>'endpoint')
 THEN RAISE EXCEPTION 'ASSORTMENT_RATE'; END IF;
 INSERT INTO umma_private.cafe_push_subscriptions(order_id,assortment_client_key,endpoint,subscription,language,expires_at)
  VALUES(NULL,p_client,p_subscription->>'endpoint',p_subscription,left(coalesce(p_language,'en'),5),now()+interval '90 days')
 ON CONFLICT(assortment_client_key,endpoint)
 DO UPDATE SET subscription=excluded.subscription,language=excluded.language,expires_at=excluded.expires_at;
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_push_subscribe(text,jsonb,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_push_subscribe(text,jsonb,text) TO service_role;

CREATE FUNCTION umma_private.cafe_notify_dish_waits(p_location uuid,p_product uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF NOT umma_private.cafe_assortment_live() OR
  NOT umma_private.cafe_dish_ready_for_alert(p_location,p_product) THEN RETURN; END IF;
 WITH notified AS (
  UPDATE umma_private.cafe_dish_waits SET notified_at=now()
   WHERE location_id=p_location AND product_id=p_product AND cancelled_at IS NULL AND notified_at IS NULL
   RETURNING id,client_key
 )
 INSERT INTO umma_private.cafe_push_jobs(subscription_id,dish_wait_id,payload)
  SELECT s.id,n.id,jsonb_build_object('kind','dish_available','productId',p_product,'product',umma_private.cafe_dish_card(p_product))
  FROM notified n JOIN umma_private.cafe_push_subscriptions s ON s.assortment_client_key=n.client_key
  WHERE s.expires_at>now();
 IF FOUND THEN PERFORM public.cafe_push_wake(); END IF;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_notify_dish_waits(uuid,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION umma_private.cafe_scan_dish_waits()
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE watched record;
BEGIN
 IF NOT umma_private.cafe_assortment_live() THEN RETURN; END IF;
 FOR watched IN SELECT DISTINCT location_id,product_id FROM umma_private.cafe_dish_waits
   WHERE notified_at IS NULL AND cancelled_at IS NULL ORDER BY location_id,product_id
 LOOP
  IF pg_try_advisory_xact_lock_shared(hashtextextended('cafe-assortment:'||watched.location_id::text,0)) THEN
   PERFORM umma_private.cafe_notify_dish_waits(watched.location_id,watched.product_id);
  END IF;
 END LOOP;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_scan_dish_waits() FROM PUBLIC,anon,authenticated;
CREATE INDEX cafe_dish_waits_active_by_dish ON umma_private.cafe_dish_waits(location_id,product_id)
 WHERE notified_at IS NULL AND cancelled_at IS NULL;
SELECT cron.schedule('umma-cafe-assortment-wait-scan','* * * * *','SELECT umma_private.cafe_scan_dish_waits()');

CREATE FUNCTION umma_private.cafe_dish_wait_push_delivery()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF NEW.dish_wait_id IS NOT NULL AND OLD.sent_at IS NULL AND NEW.sent_at IS NOT NULL AND NEW.last_error IS NULL THEN
  UPDATE umma_private.cafe_dish_waits SET push_delivered_at=coalesce(push_delivered_at,NEW.sent_at)
   WHERE id=NEW.dish_wait_id;
 END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_dish_wait_push_delivery() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cafe_dish_wait_push_delivery AFTER UPDATE OF sent_at ON umma_private.cafe_push_jobs
 FOR EACH ROW EXECUTE FUNCTION umma_private.cafe_dish_wait_push_delivery();

CREATE FUNCTION public.cafe_assortment_staff(p_actor bigint,p_action text,p_location uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 role text := umma_private.cafe_assortment_staff_role(p_actor,p_location);
 owner_settings boolean := public.cafe_can_correct_orders(p_actor);
 product uuid := nullif(p_data->>'productId','')::uuid;
 request_id uuid := nullif(p_data->>'requestId','')::uuid;
 setting umma_private.cafe_sale_settings;
 request_row umma_private.cafe_special_requests;
 item public.products;
 next_state text;
 agreed_at timestamptz;
 agreed_total integer;
 decision text := coalesce(trim(p_data->>'decisionNote'),'');
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR role IS NULL THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 IF NOT umma_private.cafe_assortment_live() THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
 IF p_action='staffList' THEN
  RETURN jsonb_build_object('ok',true,'canConfigure',owner_settings,'canDecide',role IN ('owner','manager'),'canIntake',role IN ('owner','manager','cashier'),
   'products',coalesce((SELECT jsonb_agg(a || umma_private.cafe_dish_card((a->>'id')::uuid) ||
    jsonb_build_object('revision',s.revision,
      'waiting',(SELECT count(*) FROM umma_private.cafe_dish_waits w
        WHERE w.location_id=p_location AND w.product_id=s.product_id AND w.cancelled_at IS NULL AND w.notified_at IS NULL),
      'notified',(SELECT count(DISTINCT w.client_key) FROM umma_private.cafe_dish_waits w
        WHERE w.location_id=p_location AND w.product_id=s.product_id AND (w.push_delivered_at IS NOT NULL OR w.read_at IS NOT NULL)),
      'converted',(SELECT count(DISTINCT w.conversion_order_id) FROM umma_private.cafe_dish_waits w
        JOIN public.cafe_orders o ON o.id=w.conversion_order_id AND o.status<>'cancelled'
        WHERE w.location_id=p_location AND w.product_id=s.product_id),
      'activeRequests',(SELECT count(*) FROM umma_private.cafe_special_requests r
        WHERE r.location_id=p_location AND r.product_id=s.product_id AND r.state IN ('pending','proposed','confirmed','awaiting_payment')),
      'requestedPortions',(SELECT coalesce(sum(r.quantity),0) FROM umma_private.cafe_special_requests r
        WHERE r.location_id=p_location AND r.product_id=s.product_id AND r.state IN ('pending','proposed','confirmed','awaiting_payment'))
    ) ORDER BY p.sort_order,p.name_ru)
    FROM jsonb_array_elements(public.cafe_assortment_catalog(p_location)) a
    JOIN umma_private.cafe_sale_settings s ON s.location_id=p_location AND s.product_id=(a->>'id')::uuid
    JOIN public.products p ON p.id=s.product_id),'[]'::jsonb),
   'requests',coalesce((SELECT jsonb_agg(row.value) FROM (
    SELECT to_jsonb(r)-'client_key' || jsonb_build_object('product',umma_private.cafe_dish_card(r.product_id))
      AS value FROM umma_private.cafe_special_requests r WHERE r.location_id=p_location
    ORDER BY (r.state='pending') DESC,r.updated_at DESC LIMIT 100
   ) row),'[]'::jsonb));
 END IF;
 IF p_action='activeWaits' AND role IN ('owner','manager','kitchen') THEN
  RETURN jsonb_build_object('ok',true,'waits',coalesce((SELECT jsonb_agg(row.value) FROM (
   SELECT jsonb_build_object('id',id,'createdAt',created_at) AS value FROM umma_private.cafe_dish_waits
    WHERE location_id=p_location AND product_id=product AND notified_at IS NULL AND cancelled_at IS NULL
    ORDER BY created_at DESC LIMIT 200
  ) row),'[]'::jsonb));
 END IF;
 IF p_action IN ('setSale','configure') THEN
  IF role NOT IN ('owner','manager','kitchen') OR p_action='configure' AND NOT owner_settings THEN
    RAISE EXCEPTION 'ASSORTMENT_ACCESS';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('cafe-assortment:'||p_location::text,0));
  SELECT * INTO setting FROM umma_private.cafe_sale_settings WHERE location_id=p_location AND product_id=product FOR UPDATE;
  IF NOT FOUND OR (p_data->>'revision')::integer IS DISTINCT FROM setting.revision THEN
    RAISE EXCEPTION 'ASSORTMENT_CONFLICT';
  END IF;
  SELECT * INTO item FROM public.products WHERE id=product AND is_active AND product_type='cafe';
  IF NOT FOUND THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
  IF p_action='configure' THEN
   IF p_data->>'kind' NOT IN ('permanent','special','request_only') OR
      item.sku='UMMA-CAFE-QURUTOB' AND p_data->>'kind' IS DISTINCT FROM 'request_only'
   THEN RAISE EXCEPTION 'ASSORTMENT_INVALID_REQUEST'; END IF;
   UPDATE public.products SET cafe_assortment_type=p_data->>'kind' WHERE id=product;
   UPDATE umma_private.cafe_sale_settings
    SET hidden=(p_data->>'hidden')::boolean, allow_wait=(p_data->>'allowWait')::boolean,
     allow_request=(p_data->>'allowRequest')::boolean,min_portions=(p_data->>'minPortions')::integer,
     lead_minutes=(p_data->>'leadMinutes')::integer,
     selling=selling AND p_data->>'kind'<>'request_only',revision=revision+1
    WHERE location_id=p_location AND product_id=product;
  ELSE
   IF (p_data->>'selling')::boolean AND (item.cafe_assortment_type='request_only' OR item.catalog_preview OR item.price_vnd<=0) THEN
    RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE';
   END IF;
   UPDATE umma_private.cafe_sale_settings SET selling=(p_data->>'selling')::boolean,revision=revision+1
    WHERE location_id=p_location AND product_id=product;
  END IF;
  PERFORM umma_private.cafe_notify_dish_waits(p_location,product);
  RETURN '{"ok":true}'::jsonb;
 END IF;
 IF NOT role IN ('owner','manager') THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 SELECT * INTO request_row FROM umma_private.cafe_special_requests WHERE id=request_id AND location_id=p_location FOR UPDATE;
 IF NOT FOUND OR request_row.state NOT IN ('pending','proposed','confirmed')
   OR (p_data->>'revision')::integer IS DISTINCT FROM request_row.revision
 THEN RAISE EXCEPTION 'ASSORTMENT_CONFLICT'; END IF;
 IF p_action='rejectRequest' AND length(decision) BETWEEN 1 AND 500 THEN
  next_state:='rejected';
 ELSIF p_action IN ('proposeRequest','confirmRequest') THEN
  SELECT * INTO item FROM public.products WHERE id=request_row.product_id AND is_active;
  agreed_at:=CASE WHEN p_action='confirmRequest' THEN request_row.requested_at
    ELSE (p_data->>'offeredAt')::timestamptz END;
  IF agreed_at IS NULL OR agreed_at<=now() OR agreed_at>now()+interval '180 days'
    THEN RAISE EXCEPTION 'ASSORTMENT_INVALID_REQUEST'; END IF;
  IF item.catalog_preview OR item.price_vnd IS NULL OR item.price_vnd<=0 OR
     item.sku='UMMA-CAFE-QURUTOB' AND (item.weight_value IS NULL OR NOT EXISTS (
       SELECT 1 FROM umma_private.cafe_sale_settings s
        WHERE s.location_id=p_location AND s.product_id=item.id AND s.lead_minutes IS NOT NULL
     ) OR NOT EXISTS (
       SELECT 1 FROM public.recipes r WHERE r.product_id=item.id AND r.is_active
     )) THEN RAISE EXCEPTION 'ASSORTMENT_UNPRICED'; END IF;
  agreed_total:=item.price_vnd*request_row.quantity;
  next_state:=CASE WHEN p_action='proposeRequest' THEN 'proposed' ELSE 'confirmed' END;
 ELSE
  RAISE EXCEPTION 'ASSORTMENT_INVALID_REQUEST';
 END IF;
 UPDATE umma_private.cafe_special_requests SET state=next_state,offered_at=agreed_at,
  offer_amount_vnd=agreed_total,decision_note=decision,handled_by=p_actor,revision=revision+1,updated_at=now()
 WHERE id=request_id;
 INSERT INTO umma_private.cafe_assortment_messages(client_key,request_id,state)
 VALUES(request_row.client_key,request_id,next_state);
 INSERT INTO umma_private.cafe_push_jobs(subscription_id,payload)
  SELECT id,jsonb_build_object('kind','special_request','requestId',request_id,'state',next_state,
   'product',umma_private.cafe_dish_card(request_row.product_id)) FROM umma_private.cafe_push_subscriptions
  WHERE assortment_client_key=request_row.client_key AND expires_at>now();
 IF FOUND THEN PERFORM public.cafe_push_wake(); END IF;
 RETURN '{"ok":true}'::jsonb;
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_staff(bigint,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_staff(bigint,text,uuid,jsonb) TO service_role;


-- A linked order owns every payment and inventory operation. The guest request
-- key and the private request owner are both checked when returning the order.
ALTER TABLE umma_private.cafe_special_requests
 ADD COLUMN checkout_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
 ADD COLUMN counter_claim_until timestamptz;
ALTER TABLE public.cafe_orders ADD COLUMN special_request_scheduled_at timestamptz;

SELECT pg_temp.cafe_assortment_patch('public.cafe_assortment_customer(text,bigint,text,uuid,jsonb)',
 $old$to_jsonb(r)-'client_key'-'handled_by'$old$,
 $new$to_jsonb(r)-'client_key'-'handled_by'-'checkout_key'-'counter_claim_until'$new$);
SELECT pg_temp.cafe_assortment_patch('public.cafe_assortment_staff(bigint,text,uuid,jsonb)',
 $old$to_jsonb(r)-'client_key' ||$old$,
 $new$to_jsonb(r)-'client_key'-'checkout_key'-'counter_claim_until' ||$new$);

-- Only the checkout transaction with the approved exact line can use a
-- scheduled request while ordinary ordering of the item is paused.
SELECT pg_temp.cafe_assortment_patch('public.reserve_cafe_inventory_for_order_item()',
 $old$v_stock_quantity:=umma_private.cafe_egg_extra_count(NEW.combo_selection);$old$,
 $new$v_stock_quantity:=umma_private.cafe_egg_extra_count(NEW.combo_selection);
      IF umma_private.cafe_assortment_live() AND v_stock_quantity>0 AND EXISTS (
        SELECT 1 FROM public.products p
        WHERE p.sku='UMMA-CAFE-FRIED-EGGS-EXTRA' AND p.is_active
          AND NOT umma_private.cafe_sale_enabled(v_location_id,p.id)
      ) THEN RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: eggs'; END IF;$new$);

SELECT pg_temp.cafe_assortment_patch('public.reserve_cafe_inventory_for_order_item()',
 $old$IF NOT umma_private.cafe_sale_enabled(v_location_id,NEW.product_id) THEN$old$,
 $new$IF NOT umma_private.cafe_sale_enabled(v_location_id,NEW.product_id)
   AND NOT EXISTS (SELECT 1 FROM umma_private.cafe_special_requests r
    WHERE r.checkout_key::text=current_setting('umma.assortment_checkout',true)
      AND r.product_id=NEW.product_id AND r.location_id=v_location_id
      AND r.quantity=NEW.quantity AND r.state='confirmed' AND r.order_id IS NULL
      AND r.offer_amount_vnd=NEW.quantity*v_product.price_vnd AND r.offered_at>now())
  THEN$new$);

CREATE FUNCTION public.cafe_assortment_counter_intake(p_actor bigint,p_claim text,p_location uuid,p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE input_id uuid := (p_data->>'requestId')::uuid; result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_claim IS NULL OR p_claim !~ '^counter:[a-f0-9]{64}$'
 OR coalesce(umma_private.cafe_assortment_staff_role(p_actor,p_location),'') NOT IN ('owner','manager','cashier')
 THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 result:=public.cafe_assortment_customer(p_claim,NULL,'request',p_location,p_data);
 UPDATE umma_private.cafe_special_requests SET counter_claim_until=now()+interval '24 hours'
  WHERE id=input_id AND client_key=p_claim AND counter_claim_until IS NULL;
 RETURN result;
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_counter_intake(bigint,text,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_counter_intake(bigint,text,uuid,jsonb) TO service_role;

CREATE FUNCTION public.cafe_assortment_claim(p_client text,p_claim text,p_location uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR p_client IS NULL OR p_claim IS NULL
  OR p_client !~ '^(web:[a-f0-9]{64}|tg:[1-9][0-9]{0,17})$' OR p_claim !~ '^counter:[a-f0-9]{64}$'
 THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 UPDATE umma_private.cafe_special_requests
  SET client_key=p_client,counter_claim_until=NULL,updated_at=now()
  WHERE id=p_request AND location_id=p_location AND client_key=p_claim AND counter_claim_until>now();
 IF NOT FOUND THEN
  IF EXISTS (SELECT 1 FROM umma_private.cafe_special_requests
   WHERE id=p_request AND location_id=p_location AND client_key=p_client AND counter_claim_until IS NULL)
  THEN RETURN '{"ok":true}'::jsonb; END IF;
  RAISE EXCEPTION 'ASSORTMENT_ACCESS';
 END IF;
 UPDATE umma_private.cafe_assortment_messages SET client_key=p_client
  WHERE request_id=p_request AND client_key=p_claim;
 RETURN '{"ok":true}'::jsonb;
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_claim(text,text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_claim(text,text,uuid,uuid) TO service_role;

CREATE FUNCTION public.cafe_assortment_checkout(
 p_client text,p_location uuid,p_request uuid,p_ip_hash text,p_data jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 r umma_private.cafe_special_requests;
 item public.products;
 result jsonb;
 line jsonb;
 v_order_id uuid;
 required_payment text := 'qr';
 table_choice text;
 has_stock_checks boolean;
 batch_revision uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('cafe-assortment:'||p_location::text,0));
 SELECT * INTO r FROM umma_private.cafe_special_requests
  WHERE id=p_request AND client_key=p_client AND location_id=p_location FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSORTMENT_ACCESS'; END IF;
 IF r.order_id IS NOT NULL THEN
  RETURN jsonb_build_object('ok',true,'requestKey',r.checkout_key,'orderId',r.order_id);
 END IF;
 IF NOT umma_private.cafe_assortment_live() THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
 IF r.state<>'confirmed' OR r.offered_at IS NULL OR r.offered_at<=now() THEN RAISE EXCEPTION 'ASSORTMENT_CONFLICT'; END IF;
 SELECT p.* INTO item FROM public.products p JOIN umma_private.cafe_sale_settings s ON s.product_id=p.id
  WHERE p.id=r.product_id AND p.is_active AND NOT p.catalog_preview AND p.price_vnd>0
   AND s.location_id=p_location AND NOT s.hidden AND s.allow_request FOR SHARE OF p;
 IF NOT FOUND OR item.price_vnd*r.quantity IS DISTINCT FROM r.offer_amount_vnd THEN
  RAISE EXCEPTION 'ASSORTMENT_PRICE_CHANGED';
 END IF;
 SELECT ready_stock_enabled AND NOT cafe_stock_checks_paused INTO has_stock_checks
 FROM public.locations WHERE id=p_location AND is_active;
 IF NOT FOUND THEN RAISE EXCEPTION 'ASSORTMENT_UNAVAILABLE'; END IF;
 IF has_stock_checks AND NOT EXISTS (SELECT 1 FROM public.inventory i
  WHERE i.location_id=p_location AND i.product_id=umma_private.cafe_stock_product(item.id)
    AND i.ready_stock_confirmed AND i.ready_stock_state='ready' AND i.is_available
    AND i.quantity-i.reserved_quantity>=r.quantity*umma_private.cafe_stock_factor(item.id)) THEN
  SELECT i.plan_revision INTO batch_revision FROM public.inventory i
   WHERE i.location_id=p_location AND i.product_id=item.id AND i.plan_revision IS NOT NULL
    AND i.planned_ready_at>now() AND i.planned_ready_at<=r.offered_at
    AND i.planned_quantity-i.planned_reserved_quantity>=r.quantity;
  IF batch_revision IS NULL THEN RAISE EXCEPTION 'ASSORTMENT_BATCH_REQUIRED'; END IF;
 END IF;
 line:=jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
   'productId',r.product_id,'quantity',r.quantity,'planRevision',batch_revision)));
 table_choice:=CASE WHEN r.fulfillment='dine_in' THEN 'dine_in' END;
 PERFORM set_config('umma.assortment_checkout',r.checkout_key::text,true);
 IF r.fulfillment='delivery' THEN
  result:=public.submit_cafe_guest_delivery_v4(r.checkout_key,p_ip_hash,p_location,line,
    p_data->>'name',p_data->>'phone','special-request',NULL,required_payment,
    p_data->>'address',(p_data->>'latitude')::double precision,(p_data->>'longitude')::double precision,
    p_data->>'trackingHash');
 ELSE
  result:=public.submit_cafe_guest_order_v3(r.checkout_key,p_ip_hash,p_location,line,
    p_data->>'name',p_data->>'phone','special-request',table_choice,required_payment);
 END IF;
 PERFORM set_config('umma.assortment_checkout','',true);
 v_order_id:=(result->'order'->>'id')::uuid;
 IF v_order_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.cafe_orders o WHERE o.id=v_order_id
    AND o.location_id=p_location AND o.subtotal_vnd=r.offer_amount_vnd AND o.payment_status='pending') THEN
  RAISE EXCEPTION 'ASSORTMENT_PRICE_CHANGED';
 END IF;
 UPDATE public.cafe_orders o SET special_request_scheduled_at=r.offered_at,
  customer_note=coalesce(nullif(left(r.comment,250),''),o.customer_note),
  payment_timing='now',requires_prepayment=true
 WHERE o.id=v_order_id;
 UPDATE umma_private.cafe_special_requests s
 SET order_id=v_order_id,state='awaiting_payment',revision=s.revision+1,updated_at=now()
 WHERE s.id=r.id;
 RETURN jsonb_build_object('ok',true,'requestKey',r.checkout_key,'orderId',v_order_id);
END
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_checkout(text,uuid,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_checkout(text,uuid,uuid,text,jsonb) TO service_role;

CREATE FUNCTION umma_private.cafe_special_request_order_state()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE request_row umma_private.cafe_special_requests; next_state text;
BEGIN
 IF NEW.special_request_scheduled_at IS NULL THEN RETURN NEW; END IF;
 next_state := CASE
  WHEN NEW.status='cancelled' THEN 'cancelled'
  WHEN NEW.status='completed' THEN 'completed'
  WHEN NEW.payment_status='paid' THEN CASE
   WHEN NEW.status='ready' THEN 'ready'
   WHEN NEW.status='preparing' AND NOT NEW.preorder_waiting THEN 'preparing'
   WHEN NEW.preorder_waiting THEN 'scheduled'
   ELSE 'paid' END
  ELSE 'awaiting_payment'
 END;
 UPDATE umma_private.cafe_special_requests SET state=next_state,revision=revision+1,updated_at=now()
  WHERE order_id=NEW.id AND state IS DISTINCT FROM next_state RETURNING * INTO request_row;
 IF FOUND THEN
  INSERT INTO umma_private.cafe_assortment_messages(client_key,request_id,state)
   VALUES(request_row.client_key,request_row.id,next_state);
 END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_special_request_order_state() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cafe_special_request_order_state AFTER UPDATE OF status,payment_status,preorder_waiting ON public.cafe_orders
 FOR EACH ROW EXECUTE FUNCTION umma_private.cafe_special_request_order_state();

CREATE FUNCTION umma_private.cafe_record_wait_conversion(p_client text,p_order uuid)
RETURNS void LANGUAGE sql SET search_path = '' AS $$
 UPDATE umma_private.cafe_dish_waits w SET conversion_order_id=o.id
 FROM public.cafe_orders o
 WHERE o.id=p_order AND w.location_id=o.location_id AND w.client_key=p_client
  AND w.conversion_order_id IS NULL AND w.notified_at<=o.created_at
  AND w.notified_at>=o.created_at-interval '7 days'
  AND EXISTS (SELECT 1 FROM public.cafe_order_items i WHERE i.order_id=o.id
      AND (i.product_id=w.product_id OR i.combo_components @> jsonb_build_array(jsonb_build_object('productId',w.product_id))))
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_record_wait_conversion(text,uuid) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.cafe_assortment_guest_conversion(p_client text,p_key uuid,p_order uuid)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
 SELECT umma_private.cafe_record_wait_conversion(p_client,p_order)
 WHERE auth.role()='service_role' AND p_client ~ '^(web:[a-f0-9]{64}|tg:[1-9][0-9]{0,17})$'
  AND EXISTS (SELECT 1 FROM umma_private.public_guest_requests WHERE request_key=p_key AND order_id=p_order)
$$;
REVOKE ALL ON FUNCTION public.cafe_assortment_guest_conversion(text,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_assortment_guest_conversion(text,uuid,uuid) TO service_role;

CREATE FUNCTION umma_private.cafe_tg_wait_conversion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor bigint;
BEGIN
 SELECT customer_telegram_id INTO actor FROM public.cafe_orders WHERE id=NEW.order_id AND source_module='cafe';
 IF actor>0 THEN PERFORM umma_private.cafe_record_wait_conversion('tg:'||actor,NEW.order_id); END IF;
 RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_tg_wait_conversion() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER cafe_tg_wait_conversion AFTER INSERT ON public.cafe_order_items
 FOR EACH ROW EXECUTE FUNCTION umma_private.cafe_tg_wait_conversion();

COMMIT;
