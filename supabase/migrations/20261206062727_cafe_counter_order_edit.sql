CREATE OR REPLACE FUNCTION public.cafe_ready_line_guard()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.ready_stock_state IS NOT NULL THEN
    IF current_user = 'postgres'
      AND current_setting('umma.counter_edit_line', true) = OLD.id::text
    THEN RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END; END IF;
    IF TG_OP = 'UPDATE' AND OLD.ready_stock_state = 'sold'
      AND NEW.ready_stock_state = 'sold'
      AND NEW.order_id = OLD.order_id AND NEW.quantity = OLD.quantity
      AND current_user = 'postgres'
      AND current_setting('umma.owner_correction_line', true) = OLD.id::text
    THEN RETURN NEW; END IF;
    RAISE EXCEPTION 'Reserved stock lines cannot be edited or deleted; cancel the order';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE FUNCTION public.cafe_counter_order_edit(
  p_actor bigint, p_order uuid, p_revision text DEFAULT NULL,
  p_changes jsonb DEFAULT '[]', p_additions jsonb DEFAULT '[]'
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  bill public.cafe_orders%ROWTYPE;
  old_line public.cafe_order_items%ROWTYPE;
  new_line public.cafe_order_items%ROWTYPE;
  product public.products%ROWTYPE;
  lines jsonb;
  revision text;
  change jsonb;
  demand record;
  desired integer;
  delta integer;
  remaining integer;
  subtotal integer;
  next_batch timestamptz;
  legacy_units numeric;
  previous_status text;
  restock boolean;
  grows boolean := false;
  audit text[] := '{}';
BEGIN
  SELECT * INTO bill FROM public.cafe_orders WHERE id = p_order AND source_module = 'cafe' FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT FROM public.telegram_users u WHERE u.telegram_id = p_actor AND u.is_active
      AND (u.role = 'super_admin' OR (u.role IN ('employee', 'admin') AND EXISTS (
        SELECT FROM public.cafe_staff s WHERE s.telegram_id = p_actor AND s.location_id = bill.location_id
          AND s.is_active AND s.can_accept_payments AND s.staff_role IN ('manager', 'cashier', 'kitchen')
      )))
  ) THEN RAISE EXCEPTION 'COUNTER_EDIT_ACCESS'; END IF;

  -- A bank transfer can have reached the bank before a confirmation reaches the app.
  IF bill.created_via <> 'staff' OR bill.payment_status <> 'pending' OR bill.paid_at IS NOT NULL
    OR bill.status NOT IN ('pending', 'confirmed', 'preparing', 'ready')
    OR bill.payment_method <> 'cash' OR bill.delivery_status IN ('picked_up', 'delivered')
    OR bill.green_sm_booking_id IS NOT NULL
    OR EXISTS (SELECT FROM public.cafe_payment_receipts WHERE order_id = p_order AND receipt_status = 'confirmed')
    OR EXISTS (SELECT FROM public.cafe_transfer_proofs WHERE order_id = p_order AND review_status IN ('pending', 'confirmed'))
  THEN RAISE EXCEPTION 'COUNTER_EDIT_CLOSED'; END IF;

  previous_status := bill.status;
  PERFORM 1 FROM public.cafe_order_items WHERE order_id = p_order ORDER BY id FOR UPDATE;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'product_name_ru', product_name_ru, 'quantity', quantity,
    'unit_price_vnd', unit_price_vnd, 'combo_components', combo_components,
    'preorder_ready_at', preorder_ready_at
  ) ORDER BY created_at, id), '[]') INTO lines
  FROM public.cafe_order_items WHERE order_id = p_order;
  revision := md5(jsonb_build_array(bill.updated_at, bill.status, bill.total_vnd, lines)::text);
  IF p_revision IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'revision', revision, 'lines', lines,
      'deliveryFee', bill.delivery_fee_vnd, 'discount', bill.discount_vnd);
  END IF;
  IF revision <> p_revision THEN RAISE EXCEPTION 'COUNTER_EDIT_STALE'; END IF;

  IF jsonb_typeof(p_changes) IS DISTINCT FROM 'array' OR jsonb_typeof(p_additions) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_changes) > 100 OR jsonb_array_length(p_additions) > 50
    OR (SELECT count(DISTINCT value->>'lineId') FROM jsonb_array_elements(p_changes)) <> jsonb_array_length(p_changes)
  THEN RAISE EXCEPTION 'COUNTER_EDIT_INVALID'; END IF;

  -- Process reductions first so replacements can use the portions just released.
  FOR change IN SELECT x.value FROM jsonb_array_elements(p_changes) x
    LEFT JOIN public.cafe_order_items i ON i.id = (x.value->>'lineId')::uuid AND i.order_id = p_order
    ORDER BY ((x.value->>'quantity')::integer >= i.quantity), i.product_id, i.id
  LOOP
    SELECT * INTO old_line FROM public.cafe_order_items
      WHERE id = (change->>'lineId')::uuid AND order_id = p_order;
    desired := (change->>'quantity')::integer;
    IF NOT FOUND OR desired IS NULL OR desired NOT BETWEEN 0 AND 99
      OR old_line.ready_stock_state IN ('sold', 'released')
    THEN RAISE EXCEPTION 'COUNTER_EDIT_INVALID'; END IF;
    delta := desired - old_line.quantity;
    IF delta = 0 THEN CONTINUE; END IF;
    IF old_line.ready_stock_state IS NULL THEN
      -- Older inventory-controlled lines were tracked only in the movement journal.
      SELECT coalesce(sum(CASE movement_type WHEN 'reserved' THEN quantity ELSE -quantity END), 0)
        INTO legacy_units FROM public.cafe_inventory_movements
        WHERE order_id = p_order AND product_id = old_line.product_id
          AND ((movement_type = 'reserved' AND note = 'Stock reserved for order')
            OR (movement_type = 'released' AND note = 'Корректировка стойки: старый резерв'));
      IF legacy_units > 0 AND legacy_units <> (
        SELECT sum(quantity) FROM public.cafe_order_items
        WHERE order_id = p_order AND product_id = old_line.product_id AND ready_stock_state IS NULL
      ) THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
    END IF;
    IF delta < 0 THEN
      restock := old_line.ready_stock_state = 'reserved';
      IF old_line.ready_stock_state IS NULL THEN restock := legacy_units > 0; END IF;
      IF old_line.ready_stock_state = 'planned' THEN
        UPDATE public.inventory SET planned_reserved_quantity = planned_reserved_quantity + delta, updated_at = now()
          WHERE location_id = bill.location_id AND product_id = old_line.product_id
            AND plan_revision = old_line.preorder_batch_revision AND planned_reserved_quantity >= -delta;
        IF NOT FOUND THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
      ELSIF restock AND old_line.egg_units_per_portion IS NULL THEN
        FOR demand IN
          SELECT s.product_id, s.units,
            CASE WHEN old_line.combo_components IS NOT NULL OR old_line.ready_stock_state IS NULL
              THEN s.product_id ELSE umma_private.cafe_stock_product(s.product_id) END AS stock_id,
            CASE WHEN old_line.combo_components IS NOT NULL OR old_line.ready_stock_state IS NULL
              THEN s.units ELSE s.units * umma_private.cafe_stock_factor(s.product_id) END AS stock_units
          FROM (
            SELECT old_line.product_id, -delta::numeric AS units WHERE old_line.combo_components IS NULL
            UNION ALL
            SELECT c."productId", c.portions * -delta
            FROM jsonb_to_recordset(old_line.combo_components) AS c("productId" uuid, portions numeric)
          ) s ORDER BY stock_id
        LOOP
          UPDATE public.inventory SET reserved_quantity = reserved_quantity - demand.stock_units, updated_at = now()
            WHERE location_id = bill.location_id AND product_id = demand.stock_id
              AND reserved_quantity >= demand.stock_units;
          IF NOT FOUND THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
          INSERT INTO public.cafe_inventory_movements(location_id, product_id, order_id, actor_telegram_id, movement_type, quantity, note)
            VALUES (bill.location_id, demand.product_id, p_order, p_actor, 'released', demand.units,
              CASE WHEN old_line.ready_stock_state IS NULL THEN 'Корректировка стойки: старый резерв' ELSE 'Корректировка стойки' END);
        END LOOP;
      END IF;
      IF old_line.accounting_stock_item_id IS NOT NULL THEN
        remaining := -delta * coalesce(old_line.egg_units_per_portion, 1);
        UPDATE public.stock_balances SET quantity_reserved = quantity_reserved - remaining, updated_at = now()
          WHERE location_id = bill.location_id AND stock_item_id = old_line.accounting_stock_item_id
            AND quantity_reserved >= remaining;
        IF NOT FOUND THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
      END IF;
    ELSE
      -- Reserve only the extra portions through the normal checkout triggers.
      INSERT INTO public.cafe_order_items(order_id, product_id, product_name_ru, product_name_vi, product_name_en,
        quantity, unit_price_vnd, combo_selection, preorder_batch_revision)
      VALUES (p_order, old_line.product_id, old_line.product_name_ru, old_line.product_name_vi, old_line.product_name_en,
        delta, old_line.unit_price_vnd, old_line.combo_selection, old_line.preorder_batch_revision)
      RETURNING * INTO new_line;
      IF ROW(new_line.unit_price_vnd, new_line.ready_stock_state,
        new_line.preorder_ready_at, new_line.accounting_stock_item_id, new_line.egg_units_per_portion)
      IS DISTINCT FROM ROW(old_line.unit_price_vnd, old_line.ready_stock_state,
        old_line.preorder_ready_at, old_line.accounting_stock_item_id, old_line.egg_units_per_portion)
      OR (SELECT jsonb_agg(value - 'availablePortions') FROM jsonb_array_elements(new_line.combo_components))
        IS DISTINCT FROM
        (SELECT jsonb_agg(value - 'availablePortions') FROM jsonb_array_elements(old_line.combo_components))
      THEN RAISE EXCEPTION 'COUNTER_EDIT_PRICE'; END IF;
      IF old_line.ready_stock_state IS NULL AND coalesce(legacy_units > 0, false) IS DISTINCT FROM EXISTS (
        SELECT FROM public.cafe_inventory_movements WHERE order_id = p_order AND product_id = old_line.product_id
          AND movement_type = 'reserved' AND note = 'Stock reserved for order'
        GROUP BY product_id
        HAVING sum(quantity) - coalesce((
          SELECT sum(quantity) FROM public.cafe_inventory_movements
          WHERE order_id = p_order AND product_id = old_line.product_id
            AND movement_type = 'released' AND note = 'Корректировка стойки: старый резерв'
        ), 0) > legacy_units
      ) THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
      PERFORM set_config('umma.counter_edit_line', new_line.id::text, true);
      DELETE FROM public.cafe_order_items WHERE id = new_line.id;
      grows := true;
    END IF;
    PERFORM set_config('umma.counter_edit_line', old_line.id::text, true);
    IF desired = 0 THEN
      DELETE FROM public.cafe_order_items WHERE id = old_line.id;
    ELSE
      UPDATE public.cafe_order_items SET quantity = desired WHERE id = old_line.id;
    END IF;
    audit := array_append(audit, format('%s: %s → %s', old_line.product_name_ru, old_line.quantity, desired));
  END LOOP;
  PERFORM set_config('umma.counter_edit_line', '', true);

  FOR change IN SELECT value FROM jsonb_array_elements(p_additions) ORDER BY value->>'productId'
  LOOP
    desired := (change->>'quantity')::integer;
    IF desired IS NULL OR desired NOT BETWEEN 1 AND 99 THEN RAISE EXCEPTION 'COUNTER_EDIT_INVALID'; END IF;
    SELECT * INTO product FROM public.products WHERE id = (change->>'productId')::uuid
      AND product_type = 'cafe' AND is_active AND NOT catalog_preview;
    IF NOT FOUND THEN RAISE EXCEPTION 'COUNTER_EDIT_STOCK'; END IF;
    INSERT INTO public.cafe_order_items(order_id, product_id, product_name_ru, product_name_vi, product_name_en,
      quantity, unit_price_vnd, combo_selection, preorder_batch_revision, created_at)
    VALUES (p_order, product.id, product.name_ru, product.name_vi, product.name_en, desired,
      umma_private.cafe_combo_checkout_price(bill.location_id, product.id, product.price_vnd, change),
      nullif(change->'comboSelection', 'null'), (change->>'planRevision')::uuid, clock_timestamp())
    RETURNING * INTO new_line;
    IF new_line.unit_price_vnd IS DISTINCT FROM (change->>'expectedUnitPriceVnd')::integer
    THEN RAISE EXCEPTION 'COUNTER_EDIT_PRICE'; END IF;
    grows := true;
    audit := array_append(audit, format('+ %s × %s', new_line.product_name_ru, desired));
  END LOOP;

  IF cardinality(audit) = 0 THEN RETURN jsonb_build_object('ok', true, 'totalVnd', bill.total_vnd); END IF;
  SELECT count(*), coalesce(sum(line_total_vnd), 0), max(preorder_ready_at) FILTER (WHERE ready_stock_state = 'planned')
    INTO remaining, subtotal, next_batch FROM public.cafe_order_items WHERE order_id = p_order;
  IF remaining = 0 THEN RAISE EXCEPTION 'COUNTER_EDIT_EMPTY'; END IF;
  UPDATE public.cafe_orders SET subtotal_vnd = subtotal,
    total_vnd = greatest(0, subtotal + coalesce(delivery_fee_vnd, 0) - coalesce(discount_vnd, 0)),
    preorder_waiting = next_batch IS NOT NULL, preorder_expected_at = next_batch,
    status = CASE WHEN grows AND status = 'ready' THEN 'confirmed' ELSE status END,
    accepted_by_telegram_id = CASE WHEN grows AND status = 'ready' THEN NULL ELSE accepted_by_telegram_id END,
    accepted_at = CASE WHEN grows AND status = 'ready' THEN NULL ELSE accepted_at END,
    preparation_station = CASE WHEN grows AND status = 'ready' THEN NULL ELSE preparation_station END,
    updated_at = clock_timestamp()
    WHERE id = p_order RETURNING * INTO bill;

  UPDATE public.cafe_payment_screens SET cash_received_preview = NULL WHERE order_id = p_order;
  INSERT INTO public.cafe_order_events(order_id, actor_telegram_id, from_status, to_status, note)
    VALUES (p_order, p_actor, previous_status, bill.status, 'Корректировка стойки: ' || array_to_string(audit, '; '));
  BEGIN
    PERFORM realtime.send('{}'::jsonb, 'order-change', 'umma-fulfillment', false);
  EXCEPTION WHEN OTHERS THEN
    -- Staff polling also picks up the updated order if Realtime is unavailable.
    NULL;
  END;
  RETURN jsonb_build_object('ok', true, 'totalVnd', bill.total_vnd);
END;
$$;

REVOKE ALL ON FUNCTION public.cafe_counter_order_edit(bigint, uuid, text, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cafe_counter_order_edit(bigint, uuid, text, jsonb, jsonb) TO service_role;
