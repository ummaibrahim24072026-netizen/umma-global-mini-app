ALTER TABLE umma_private.cafe_dish_waits ADD COLUMN IF NOT EXISTS voter_name text CHECK (voter_name IS NULL OR char_length(voter_name) BETWEEN 1 AND 80);

CREATE OR REPLACE FUNCTION public.cafe_assortment_customer(p_client text, p_actor bigint, p_action text, p_location uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    SELECT to_jsonb(r)-'client_key'-'handled_by'-'checkout_key'-'counter_claim_until' ||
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
   IF p_data ? 'voterName' AND (jsonb_typeof(p_data->'voterName') IS DISTINCT FROM 'string' OR length(trim(p_data->>'voterName')) NOT BETWEEN 1 AND 80) THEN RAISE EXCEPTION 'ASSORTMENT_INVALID_REQUEST'; END IF;
   INSERT INTO umma_private.cafe_dish_waits(location_id,product_id,client_key,actor_id,voter_name)
    VALUES(p_location,product,p_client,p_actor,CASE WHEN p_actor IS NULL THEN nullif(trim(p_data->>'voterName'),'') ELSE NULL END) ON CONFLICT DO NOTHING;
   IF p_actor IS NULL AND nullif(trim(p_data->>'voterName'),'') IS NOT NULL THEN
    UPDATE umma_private.cafe_dish_waits SET voter_name=trim(p_data->>'voterName')
    WHERE client_key=p_client AND location_id=p_location AND product_id=product AND notified_at IS NULL AND cancelled_at IS NULL;
   END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION public.cafe_assortment_staff(p_actor bigint, p_action text, p_location uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  RETURN jsonb_build_object('ok',true,'canConfigure',owner_settings,'canViewVoters',role='owner','canDecide',role IN ('owner','manager'),'canIntake',role IN ('owner','manager','cashier'),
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
    SELECT to_jsonb(r)-'client_key'-'checkout_key'-'counter_claim_until' || jsonb_build_object('product',umma_private.cafe_dish_card(r.product_id))
      AS value FROM umma_private.cafe_special_requests r WHERE r.location_id=p_location
    ORDER BY (r.state='pending') DESC,r.updated_at DESC LIMIT 100
   ) row),'[]'::jsonb));
 END IF;
 IF p_action='activeWaits' AND role IN ('owner','manager','kitchen') THEN
  RETURN jsonb_build_object('ok',true,'waits',coalesce((SELECT jsonb_agg(row.value) FROM (
   SELECT jsonb_build_object('id',w.id,'createdAt',w.created_at) ||
      CASE WHEN role='owner' THEN jsonb_build_object('voterName',coalesce(nullif(trim(concat_ws(' ',p.first_name,p.last_name)),''),nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),nullif(p.username,''),nullif(u.username,''),w.voter_name),'identifiedBy',CASE WHEN w.actor_id IS NOT NULL THEN 'telegram' WHEN w.voter_name IS NOT NULL THEN 'self_reported' ELSE 'anonymous' END) ELSE '{}'::jsonb END AS value
    FROM umma_private.cafe_dish_waits w
    LEFT JOIN public.profiles p ON p.telegram_id=w.actor_id
    LEFT JOIN public.telegram_users u ON u.telegram_id=w.actor_id
    WHERE w.location_id=p_location AND w.product_id=product AND w.notified_at IS NULL AND w.cancelled_at IS NULL
    ORDER BY w.created_at DESC LIMIT 200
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
$function$
;
