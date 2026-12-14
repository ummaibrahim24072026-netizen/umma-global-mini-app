-- REVIEW / TEST ONLY. Not applied to production. Requires Edge and UI integration.
-- Use an independent quote request before creating an invoice; no guessed shipping price.
CREATE TABLE umma_private.cafe_green_quote_requests (
 request_key uuid PRIMARY KEY,
 location_id uuid NOT NULL REFERENCES public.locations(id),
 ip_hash text NOT NULL CHECK(ip_hash ~ '^[a-f0-9]{64}$'),
 address text NOT NULL CHECK(length(address) BETWEEN 8 AND 250),
 latitude double precision NOT NULL,
 longitude double precision NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '15 minutes'),
 green_cost_vnd integer CHECK(green_cost_vnd BETWEEN 1 AND 1000000),
 markup_bps integer NOT NULL DEFAULT 1500 CHECK(markup_bps=1500),
 markup_vnd integer GENERATED ALWAYS AS (round(green_cost_vnd::numeric*markup_bps/10000)::integer) STORED,
 customer_fee_vnd integer GENERATED ALWAYS AS (green_cost_vnd+round(green_cost_vnd::numeric*markup_bps/10000)::integer) STORED,
 confirmed_at timestamptz,
 confirmed_by bigint,
 used_order_id uuid UNIQUE REFERENCES public.cafe_orders(id),
 CHECK((green_cost_vnd IS NULL AND confirmed_at IS NULL AND confirmed_by IS NULL)
    OR (green_cost_vnd IS NOT NULL AND confirmed_at IS NOT NULL AND confirmed_by IS NOT NULL)),
 CHECK(used_order_id IS NULL OR confirmed_at IS NOT NULL)
);
CREATE INDEX cafe_green_quotes_pending_idx ON umma_private.cafe_green_quote_requests(location_id,created_at) WHERE used_order_id IS NULL AND confirmed_at IS NULL;
CREATE INDEX cafe_green_quotes_rate_idx ON umma_private.cafe_green_quote_requests(ip_hash,created_at);
ALTER TABLE umma_private.cafe_green_quote_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON umma_private.cafe_green_quote_requests FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON umma_private.cafe_green_quote_requests TO service_role;

CREATE FUNCTION public.cafe_green_quote_request(p_key uuid,p_location uuid,p_address text,p_lat double precision,p_lng double precision,p_ip_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $fn$
DECLARE q umma_private.cafe_green_quote_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Access denied'; END IF;
 IF p_key IS NULL OR p_ip_hash IS NULL OR p_ip_hash !~ '^[a-f0-9]{64}$'
 OR p_address IS NULL OR length(trim(p_address)) NOT BETWEEN 8 AND 250 OR position('Точка доставки:' in p_address)>0
 OR p_lat IS NULL OR p_lng IS NULL OR p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180
 OR NOT EXISTS (SELECT 1 FROM public.locations l WHERE l.id=p_location AND l.is_active AND l.location_type IN ('cafe','restaurant') AND public.cafe_delivery_zone_contains(l.delivery_zone,p_lat,p_lng))
 THEN RAISE EXCEPTION 'GREEN_INVALID_DESTINATION'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('green-quote:'||p_key::text,0));
 SELECT * INTO q FROM umma_private.cafe_green_quote_requests WHERE request_key=p_key;
 IF FOUND THEN
  IF q.location_id<>p_location OR q.address<>trim(p_address) OR q.latitude<>p_lat OR q.longitude<>p_lng THEN RAISE EXCEPTION 'GREEN_ADDRESS_CHANGED'; END IF;
 ELSE
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('green-quote-ip:'||p_ip_hash,0));
  IF (SELECT count(*) FROM umma_private.cafe_green_quote_requests WHERE ip_hash=p_ip_hash AND created_at>clock_timestamp()-interval '15 minutes')>=20 THEN RAISE EXCEPTION 'GREEN_QUOTE_RATE_LIMIT'; END IF;
  INSERT INTO umma_private.cafe_green_quote_requests(request_key,location_id,address,latitude,longitude,ip_hash)
  VALUES(p_key,p_location,trim(p_address),p_lat,p_lng,p_ip_hash) RETURNING * INTO q;
 END IF;
 RETURN jsonb_build_object('ok',true,'quoteStatus',CASE WHEN q.used_order_id IS NOT NULL THEN 'used' WHEN q.expires_at<=clock_timestamp() THEN 'expired' WHEN q.confirmed_at IS NULL THEN 'pending' ELSE 'confirmed' END,'deliveryFeeVnd',CASE WHEN q.expires_at>clock_timestamp() AND q.used_order_id IS NULL THEN q.customer_fee_vnd END,'expiresAt',q.expires_at);
END $fn$;

CREATE FUNCTION public.cafe_green_quote_status(p_key uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $fn$
DECLARE q umma_private.cafe_green_quote_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Access denied'; END IF;
 SELECT * INTO q FROM umma_private.cafe_green_quote_requests WHERE request_key=p_key;
 IF NOT FOUND THEN RAISE EXCEPTION 'GREEN_QUOTE_NOT_FOUND'; END IF;
 RETURN jsonb_build_object('ok',true,'quoteStatus',CASE WHEN q.used_order_id IS NOT NULL THEN 'used' WHEN q.expires_at<=clock_timestamp() THEN 'expired' WHEN q.confirmed_at IS NULL THEN 'pending' ELSE 'confirmed' END,'deliveryFeeVnd',CASE WHEN q.expires_at>clock_timestamp() AND q.used_order_id IS NULL THEN q.customer_fee_vnd END,'expiresAt',q.expires_at);
END $fn$;

-- Staff identity must be supplied ONLY by the existing authenticated cafe-kitchen Edge function.
CREATE FUNCTION public.cafe_green_quote_list(p_actor bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $fn$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Access denied'; END IF;
 RETURN jsonb_build_object('ok',true,'requests',coalesce((SELECT jsonb_agg(to_jsonb(a) ORDER BY a.created_at)
 FROM (SELECT q.request_key,q.location_id,q.address,q.latitude,q.longitude,q.created_at,q.expires_at,l.address AS pickup_address
 FROM umma_private.cafe_green_quote_requests q JOIN public.locations l ON l.id=q.location_id
 WHERE q.confirmed_at IS NULL AND q.used_order_id IS NULL AND q.expires_at>clock_timestamp()
 AND EXISTS(SELECT 1 FROM public.telegram_users u WHERE u.telegram_id=p_actor AND u.is_active
  AND (u.role='super_admin' OR (u.role IN ('admin','employee') AND EXISTS(SELECT 1 FROM public.cafe_staff s
   WHERE s.telegram_id=u.telegram_id AND s.location_id=q.location_id AND s.is_active AND s.staff_role IN ('manager','cashier','waiter')))))
 ORDER BY q.created_at LIMIT 50) a),'[]'::jsonb));
END $fn$;

CREATE FUNCTION public.cafe_green_quote_confirm(p_actor bigint,p_key uuid,p_green_cost integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $fn$
DECLARE q umma_private.cafe_green_quote_requests%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Access denied'; END IF;
 IF p_green_cost IS NULL OR p_green_cost NOT BETWEEN 1 AND 1000000 THEN RAISE EXCEPTION 'GREEN_INVALID_COST'; END IF;
 SELECT * INTO q FROM umma_private.cafe_green_quote_requests WHERE request_key=p_key FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.telegram_users u WHERE u.telegram_id=p_actor AND u.is_active
 AND (u.role='super_admin' OR (u.role IN ('admin','employee') AND EXISTS(SELECT 1 FROM public.cafe_staff s
 WHERE s.telegram_id=u.telegram_id AND s.location_id=q.location_id AND s.is_active AND s.staff_role IN ('manager','cashier','waiter')))))
 THEN RAISE EXCEPTION 'GREEN_QUOTE_ACCESS'; END IF;
 IF q.used_order_id IS NOT NULL OR q.expires_at<=clock_timestamp() THEN RAISE EXCEPTION 'GREEN_QUOTE_EXPIRED'; END IF;
 IF q.confirmed_at IS NOT NULL THEN
  IF q.green_cost_vnd<>p_green_cost THEN RAISE EXCEPTION 'GREEN_QUOTE_ALREADY_CONFIRMED'; END IF;
 ELSE
  UPDATE umma_private.cafe_green_quote_requests SET green_cost_vnd=p_green_cost,confirmed_by=p_actor,confirmed_at=clock_timestamp(),
  expires_at=clock_timestamp()+interval '10 minutes' WHERE request_key=p_key RETURNING * INTO q;
 END IF;
 RETURN jsonb_build_object('ok',true,'greenCostVnd',q.green_cost_vnd,'markupVnd',q.markup_vnd,'deliveryFeeVnd',q.customer_fee_vnd,'expiresAt',q.expires_at);
END $fn$;

-- Atomic quote gate inside the existing create RPC, after idempotent replay but before any new order insert.
-- This patch MUST be rolled out in coordination with guest and staff Edge endpoints and menu UI.
DO $patch$
DECLARE d text; a constant text:='insert into umma_private.public_guest_requests(request_key,ip_hash) values(p_request_key,p_ip_hash);';
 oldfee constant text:='30000 as amount';
 olddecl constant text:='v_count int;';
 consume constant text:='update umma_private.public_guest_requests set order_id=v_order.id where request_key=p_request_key;';
BEGIN
 SELECT pg_get_functiondef('public.submit_cafe_guest_delivery_v4(uuid,text,uuid,jsonb,text,text,text,text,text,text,double precision,double precision,text)'::regprocedure) INTO d;
 IF d IS NULL OR position('GREEN_COD_UNAVAILABLE' in d)=0 OR position('else ''awaiting'' end' in d)=0
 OR (length(d)-length(replace(d,a,'')))/length(a)<>1 OR (length(d)-length(replace(d,oldfee,'')))/length(oldfee)<>1
 OR (length(d)-length(replace(d,olddecl,'')))/length(olddecl)<>1 OR (length(d)-length(replace(d,consume,'')))/length(consume)<>1
 THEN RAISE EXCEPTION 'Checkout changed; review patch'; END IF;
 d:=replace(d,olddecl,olddecl||' v_green_quote umma_private.cafe_green_quote_requests%ROWTYPE;');
 d:=replace(d,a,$gate$
 SELECT * INTO v_green_quote FROM umma_private.cafe_green_quote_requests WHERE request_key=p_request_key FOR UPDATE;
 IF NOT FOUND OR v_green_quote.confirmed_at IS NULL OR v_green_quote.used_order_id IS NOT NULL
 OR v_green_quote.expires_at<=clock_timestamp() OR v_green_quote.location_id<>p_location_id
 OR v_green_quote.address<>trim(p_address) OR v_green_quote.latitude<>p_lat OR v_green_quote.longitude<>p_lng
 THEN RAISE EXCEPTION 'GREEN_QUOTE_REQUIRED'; END IF;
 $gate$||a);
 d:=replace(d,oldfee,'v_green_quote.customer_fee_vnd as amount');
 d:=replace(d,consume,consume||' UPDATE umma_private.cafe_green_quote_requests SET used_order_id=v_order.id WHERE request_key=p_request_key;');
 EXECUTE d;
END $patch$;

REVOKE EXECUTE ON FUNCTION public.cafe_green_quote_request(uuid,uuid,text,double precision,double precision,text),public.cafe_green_quote_status(uuid),public.cafe_green_quote_list(bigint),public.cafe_green_quote_confirm(bigint,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_green_quote_request(uuid,uuid,text,double precision,double precision,text),public.cafe_green_quote_status(uuid),public.cafe_green_quote_list(bigint),public.cafe_green_quote_confirm(bigint,uuid,integer) TO service_role;
