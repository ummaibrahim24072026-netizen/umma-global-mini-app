ALTER TABLE public.cafe_order_items
  ADD COLUMN egg_units_per_portion smallint CHECK (egg_units_per_portion IN (3, 4));

CREATE FUNCTION umma_private.cafe_egg_units(p_sku text)
RETURNS smallint LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  SELECT (CASE p_sku WHEN 'UMMA-CAFE-FRIED-EGGS' THEN 3
    WHEN 'UMMA-CAFE-FRIED-EGGS-EXTRA' THEN 4 END)::smallint
$$;

CREATE FUNCTION umma_private.cafe_egg_catalog(p_location uuid, p_product uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT coalesce((
    SELECT jsonb_strip_nulls(jsonb_build_object('variantOf',v.portion_product_id,
      'available',raw.available / units.per_portion, 'stockManaged',true,
      'eggStockAvailable',raw.available, 'eggUnitsPerPortion',units.per_portion,
      'plannedQuantity',0, 'plannedAvailable',0))
    FROM public.products p
    CROSS JOIN LATERAL (SELECT umma_private.cafe_egg_units(p.sku) AS per_portion) units
    LEFT JOIN umma_private.cafe_stock_pieces v ON v.piece_product_id=p.id AND v.pieces_per_portion=1
    LEFT JOIN public.stock_items s ON s.sku='UMMA-CAFE-STOCK-EGGS' AND s.is_active AND s.base_unit='pcs'
    LEFT JOIN public.stock_balances b ON b.location_id=p_location AND b.stock_item_id=s.id
    CROSS JOIN LATERAL (SELECT floor(greatest(0,b.quantity_on_hand-b.quantity_reserved))::integer AS available) raw
    WHERE p.id=p_product AND units.per_portion IS NOT NULL
  ),'{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION umma_private.cafe_reserve_extra_egg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE units numeric := NEW.quantity * NEW.egg_units_per_portion;
BEGIN
  IF units IS NULL THEN RETURN NEW; END IF;
  UPDATE public.stock_balances b
  SET quantity_reserved=b.quantity_reserved+units, updated_at=now()
  FROM public.stock_items s, public.cafe_orders o
  WHERE o.id=NEW.order_id AND b.location_id=o.location_id AND b.stock_item_id=s.id
    AND s.sku='UMMA-CAFE-STOCK-EGGS' AND s.is_active AND s.base_unit='pcs'
    AND b.quantity_on_hand-b.quantity_reserved>=units
  RETURNING b.stock_item_id INTO NEW.accounting_stock_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: eggs'; END IF;
  RETURN NEW;
END
$$;

CREATE OR REPLACE FUNCTION umma_private.cafe_settle_extra_egg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE balance public.stock_balances%ROWTYPE;
DECLARE sold boolean := NEW.ready_stock_state='sold';
-- Older four-egg orders already reserved a ready portion and one raw egg.
DECLARE units numeric := OLD.quantity * coalesce(OLD.egg_units_per_portion,1);
BEGIN
  IF OLD.egg_units_per_portion IS NULL AND NOT EXISTS (
    SELECT 1 FROM public.products WHERE id=OLD.product_id AND sku='UMMA-CAFE-FRIED-EGGS-EXTRA'
  ) THEN RETURN NEW; END IF;
  UPDATE public.stock_balances b
  SET quantity_reserved=b.quantity_reserved-units,
    quantity_on_hand=b.quantity_on_hand-CASE WHEN sold THEN units ELSE 0 END,
    updated_at=now()
  FROM public.cafe_orders o
  WHERE o.id=OLD.order_id AND b.location_id=o.location_id AND b.stock_item_id=OLD.accounting_stock_item_id
    AND b.quantity_reserved>=units AND b.quantity_on_hand>=units
  RETURNING b.* INTO balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Egg stock reservation mismatch'; END IF;
  IF sold THEN
    INSERT INTO public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,
      unit_cost_vnd,source_type,source_id,note)
    VALUES(balance.location_id,balance.stock_item_id,'sale_out',-units,
      balance.average_unit_cost_vnd,'order',OLD.order_id,
      CASE WHEN OLD.egg_units_per_portion IS NULL THEN 'Дополнительное яйцо к яичнице' ELSE 'Яйца для яичницы' END);
  END IF;
  RETURN NEW;
END
$$;

DO $$
DECLARE source text;
DECLARE anchor text;
BEGIN
  SELECT pg_get_functiondef('public.reserve_cafe_inventory_for_order_item()'::regprocedure) INTO source;
  anchor:=$old$  v_stock_product:=umma_private.cafe_stock_product(NEW.product_id);$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe reservation routine'; END IF;
  EXECUTE replace(source,anchor,$new$
  NEW.egg_units_per_portion:=umma_private.cafe_egg_units(v_product.sku);
  IF NEW.egg_units_per_portion IS NOT NULL THEN
    PERFORM 1 FROM public.cafe_orders
    WHERE id=NEW.order_id AND status NOT IN ('completed','cancelled') FOR UPDATE;
    IF NOT FOUND OR NEW.quantity<=0 OR NEW.quantity<>trunc(NEW.quantity)
       OR NEW.preorder_batch_revision IS NOT NULL THEN
      RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: eggs';
    END IF;
    NEW.ready_stock_state:='reserved';
    NEW.unit_price_vnd:=v_product.price_vnd;
    UPDATE public.cafe_orders
    SET stock_reserved_until=coalesce(stock_reserved_until,now()+interval '15 minutes')
    WHERE id=NEW.order_id AND status='pending' AND payment_status='pending' AND accepted_by_telegram_id IS NULL;
    RETURN NEW;
  END IF;
$new$||anchor);

  SELECT pg_get_functiondef('public.cafe_ready_settle()'::regprocedure) INTO source;
  anchor:=$old$WHERE line.order_id=NEW.id AND line.ready_stock_state='reserved'$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe settlement routine'; END IF;
  EXECUTE replace(source,anchor,anchor||' AND line.egg_units_per_portion IS NULL');

  SELECT pg_get_functiondef('public.cafe_ready_catalog(uuid)'::regprocedure) INTO source;
  anchor:=$old$value || CASE WHEN v.piece_product_id IS NULL THEN '{}'::jsonb
      ELSE umma_private.cafe_extra_egg_catalog(p_location,v.portion_product_id) END$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe catalog projection'; END IF;
  source:=replace(source,anchor,$new$value || umma_private.cafe_egg_catalog(p_location,(value->>'id')::uuid)$new$);
  anchor:=$old$    LEFT JOIN umma_private.cafe_stock_pieces v ON v.piece_product_id=(value->>'id')::uuid
      AND v.pieces_per_portion=1$old$;
  IF strpos(source,anchor)=0 THEN RAISE EXCEPTION 'Expected cafe variant join'; END IF;
  EXECUTE replace(source,anchor,'');
END
$$;

REVOKE ALL ON FUNCTION umma_private.cafe_egg_units(text),
  umma_private.cafe_egg_catalog(uuid,uuid) FROM PUBLIC, anon, authenticated;
