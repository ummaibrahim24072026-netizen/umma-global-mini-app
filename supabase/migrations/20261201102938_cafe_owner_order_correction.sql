-- Correct the recorded item and its stock settlement without reopening payment.
CREATE OR REPLACE FUNCTION public.cafe_ready_line_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ready_stock_state IS NOT NULL THEN
    IF TG_OP = 'UPDATE' AND OLD.ready_stock_state = 'sold'
      AND NEW.ready_stock_state = 'sold'
      AND NEW.order_id = OLD.order_id AND NEW.quantity = OLD.quantity
      AND current_user = 'postgres'
      AND current_setting('umma.owner_correction_line', true) = OLD.id::text
    THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Reserved stock lines cannot be edited or deleted; cancel the order';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE FUNCTION public.cafe_can_correct_orders(p_actor bigint)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(count(*) = 1 AND min(telegram_id) = p_actor, false)
  FROM public.telegram_users WHERE is_active AND role = 'super_admin';
$$;
REVOKE ALL ON FUNCTION public.cafe_can_correct_orders(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_can_correct_orders(bigint) TO service_role;

CREATE FUNCTION public.cafe_owner_correct_order_item(
  p_actor bigint, p_order uuid, p_line uuid, p_expected_product uuid,
  p_replacement uuid, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  order_row public.cafe_orders%ROWTYPE;
  item public.cafe_order_items%ROWTYPE;
  replacement public.products%ROWTYPE;
  sale public.cafe_inventory_movements%ROWTYPE;
  cost_id bigint;
  replacement_cost numeric;
  candidates jsonb;
BEGIN
  IF NOT public.cafe_can_correct_orders(p_actor) THEN
    RAISE EXCEPTION 'Корректировки доступны только владельцу' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO order_row FROM public.cafe_orders
    WHERE id = p_order AND source_module = 'cafe' AND status = 'completed' AND payment_status = 'paid'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Выберите выданный и оплаченный заказ кафе'; END IF;

  SELECT * INTO item FROM public.cafe_order_items WHERE id = p_line AND order_id = p_order FOR UPDATE;
  IF NOT FOUND OR item.ready_stock_state IS DISTINCT FROM 'sold' OR item.combo_components IS NOT NULL
    OR item.accounting_stock_item_id IS NOT NULL THEN
    RAISE EXCEPTION 'Эту позицию нельзя заменить';
  END IF;
  IF p_expected_product IS DISTINCT FROM item.product_id THEN
    IF p_replacement = item.product_id THEN RETURN jsonb_build_object('ok', true); END IF;
    RAISE EXCEPTION 'Состав заказа изменился. Откройте заказ снова';
  END IF;

  IF p_replacement IS NULL THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name_ru) ORDER BY p.name_ru, p.id), '[]')
    INTO candidates
    FROM public.products p JOIN public.inventory i ON i.product_id = p.id AND i.location_id = order_row.location_id
    WHERE p.id <> item.product_id AND p.is_active AND p.product_type = 'cafe' AND NOT coalesce(p.catalog_preview, false)
      AND i.is_available AND i.ready_stock_state = 'ready'
      AND i.quantity - i.reserved_quantity >= item.quantity
      AND coalesce(i.price_vnd, p.price_vnd) = item.unit_price_vnd
      AND NOT EXISTS (SELECT FROM public.stock_items s WHERE s.linked_product_id = p.id AND s.is_active)
      AND NOT EXISTS (SELECT FROM public.cafe_combos c WHERE c.product_id = p.id);
    RETURN jsonb_build_object('ok', true, 'products', candidates);
  END IF;

  IF p_replacement = item.product_id OR length(coalesce(trim(p_reason), '')) NOT BETWEEN 3 AND 500 THEN
    RAISE EXCEPTION 'Выберите другую позицию и укажите причину';
  END IF;

  PERFORM 1 FROM public.inventory WHERE location_id = order_row.location_id
    AND product_id IN (item.product_id, p_replacement) ORDER BY product_id FOR UPDATE;

  SELECT p.* INTO replacement FROM public.products p
    JOIN public.inventory i ON i.product_id = p.id AND i.location_id = order_row.location_id
    WHERE p.id = p_replacement AND p.is_active AND p.product_type = 'cafe' AND NOT coalesce(p.catalog_preview, false)
      AND i.is_available AND i.ready_stock_state = 'ready'
      AND i.quantity - i.reserved_quantity >= item.quantity
      AND coalesce(i.price_vnd, p.price_vnd) = item.unit_price_vnd
      AND NOT EXISTS (SELECT FROM public.stock_items s WHERE s.linked_product_id = p.id AND s.is_active)
      AND NOT EXISTS (SELECT FROM public.cafe_combos c WHERE c.product_id = p.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'Для замены нужна готовая позиция по той же цене'; END IF;

  IF (SELECT count(*) FROM public.cafe_inventory_movements
    WHERE order_id = p_order AND product_id = item.product_id AND movement_type = 'sold') <> 1 THEN
    RAISE EXCEPTION 'Списание по этой позиции требует сверки';
  END IF;
  SELECT * INTO STRICT sale FROM public.cafe_inventory_movements
    WHERE order_id = p_order AND product_id = item.product_id AND movement_type = 'sold' FOR UPDATE;
  IF sale.quantity <> item.quantity THEN RAISE EXCEPTION 'Количество в списании требует сверки'; END IF;

  IF (SELECT count(*) FROM umma_private.owner_ready_cost
    WHERE order_id = p_order AND product_id = item.product_id AND event_type = 'sale') > 1 THEN
    RAISE EXCEPTION 'Себестоимость по этой позиции требует сверки';
  END IF;
  SELECT id INTO cost_id FROM umma_private.owner_ready_cost WHERE order_id = p_order
    AND product_id = item.product_id AND event_type = 'sale' AND quantity = item.quantity FOR UPDATE;
  IF NOT FOUND AND EXISTS (SELECT FROM umma_private.owner_ready_cost WHERE order_id = p_order
    AND product_id = item.product_id AND event_type = 'sale') THEN
    RAISE EXCEPTION 'Количество в учёте себестоимости требует сверки';
  END IF;

  UPDATE public.inventory SET quantity = quantity + item.quantity, updated_at = now()
    WHERE location_id = order_row.location_id AND product_id = item.product_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Не найдены остатки исходной позиции'; END IF;
  UPDATE public.inventory SET quantity = quantity - item.quantity, updated_at = now()
    WHERE location_id = order_row.location_id AND product_id = replacement.id;

  UPDATE public.cafe_inventory_movements SET product_id = replacement.id
    WHERE id = sale.id;

  replacement_cost := umma_private.owner_ready_cost_current(order_row.location_id, replacement.id);
  IF cost_id IS NOT NULL AND replacement_cost IS NOT NULL THEN
    UPDATE umma_private.owner_ready_cost SET product_id = replacement.id, unit_cost = replacement_cost
      WHERE id = cost_id;
  ELSIF cost_id IS NOT NULL THEN
    DELETE FROM umma_private.owner_ready_cost WHERE id = cost_id;
  ELSIF replacement_cost IS NOT NULL THEN
    INSERT INTO umma_private.owner_ready_cost (location_id, product_id, order_id, event_type, quantity, unit_cost)
      VALUES (order_row.location_id, replacement.id, p_order, 'sale', item.quantity, replacement_cost);
  END IF;

  PERFORM set_config('umma.owner_correction_line', item.id::text, true);
  UPDATE public.cafe_order_items
    SET product_id = replacement.id, product_name_ru = replacement.name_ru,
      product_name_vi = replacement.name_vi, product_name_en = replacement.name_en
    WHERE id = item.id;
  PERFORM set_config('umma.owner_correction_line', '', true);

  INSERT INTO public.cafe_order_events(order_id, actor_telegram_id, from_status, to_status, note)
    VALUES (p_order, p_actor, order_row.status, order_row.status, format(
      'Корректировка владельца: %s × %s → %s × %s (%s ₫ за порцию). Причина: %s',
      item.product_name_ru, item.quantity, replacement.name_ru, item.quantity, item.unit_price_vnd, trim(p_reason)
    ));
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.cafe_owner_correct_order_item(bigint, uuid, uuid, uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_owner_correct_order_item(bigint, uuid, uuid, uuid, uuid, text)
  TO service_role;
