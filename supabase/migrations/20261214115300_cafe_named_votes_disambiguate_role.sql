CREATE OR REPLACE FUNCTION public.cafe_assortment_staff(p_actor bigint, p_action text, p_location uuid, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
 role text := umma_private.cafe_assortment_staff_role(p_actor,p_location);
 show_voters boolean := role='owner';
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
      CASE WHEN show_voters THEN jsonb_build_object('voterName',coalesce(nullif(trim(concat_ws(' ',p.first_name,p.last_name)),''),nullif(trim(concat_ws(' ',u.first_name,u.last_name)),''),nullif(p.username,''),nullif(u.username,''),w.voter_name),'identifiedBy',CASE WHEN w.actor_id IS NOT NULL THEN 'telegram' WHEN w.voter_name IS NOT NULL THEN 'self_reported' ELSE 'anonymous' END) ELSE '{}'::jsonb END AS value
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
