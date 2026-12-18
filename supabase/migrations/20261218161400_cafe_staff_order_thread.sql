BEGIN;
-- Use the verified browser identity already associated with the guest checkout.
-- Do not use a phone number, display name, or a caller-provided client ID.
CREATE FUNCTION public.cafe_staff_order_thread(p_actor bigint,p_order_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE
  o public.cafe_orders;
  visitor_hash text;
  c umma_private.cafe_connect_clients;
  owner_access boolean := umma_private.connect_owner(p_actor);
BEGIN
  IF current_setting('request.jwt.claims',true)::jsonb->>'role' IS DISTINCT FROM 'service_role'
    OR p_actor IS NULL THEN RAISE EXCEPTION 'Access denied'; END IF;
  SELECT * INTO o FROM public.cafe_orders
    WHERE id=p_order_id AND created_via='customer' AND source_module='cafe';
  IF NOT FOUND OR NOT (owner_access
    OR umma_private.connect_role(p_actor,o.location_id,ARRAY['manager','cashier','waiter'])
    OR umma_private.connect_counter_inbox(p_actor,o.location_id)) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  SELECT g.token_hash INTO visitor_hash
    FROM umma_private.cafe_menu_visit_orders vo
    JOIN umma_private.cafe_menu_visits v ON v.id=vo.visit_id
    JOIN umma_private.cafe_menu_visitors g ON g.id=v.visitor_id
    WHERE vo.order_id=o.id;
  IF visitor_hash IS NULL THEN
    RETURN jsonb_build_object('ok',false,'error','У заказа нет привязанного чата UMMA. Свяжитесь с клиентом по телефону, если он указан.');
  END IF;
  INSERT INTO umma_private.cafe_connect_clients(token_hash,name)
    VALUES(visitor_hash,left(coalesce(o.customer_name,''),80))
    ON CONFLICT(token_hash) DO NOTHING;
  SELECT * INTO c FROM umma_private.cafe_connect_clients
    WHERE token_hash=visitor_hash FOR UPDATE;
  -- Staff may start an unassigned chat at their own cafe, without taking
  -- another employee's conversation or widening branch-level access.
  IF NOT umma_private.connect_can_read(p_actor,c.id)
      AND c.inbox_assignee IS NULL
      AND umma_private.connect_cafe(c.id)=o.location_id
      AND umma_private.connect_role(p_actor,o.location_id,ARRAY['cashier','waiter']) THEN
    UPDATE umma_private.cafe_connect_clients
      SET inbox_assignee=p_actor,inbox_stage='active',inbox_revision=inbox_revision+1
      WHERE id=c.id;
  END IF;
  IF NOT umma_private.connect_can_read(p_actor,c.id) THEN
    RAISE EXCEPTION 'Access denied';
  END IF;
  RETURN jsonb_build_object('ok',true,'clientId',c.id);
END;
$$;
REVOKE ALL ON FUNCTION public.cafe_staff_order_thread(bigint,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_staff_order_thread(bigint,uuid) TO service_role;
COMMIT;
