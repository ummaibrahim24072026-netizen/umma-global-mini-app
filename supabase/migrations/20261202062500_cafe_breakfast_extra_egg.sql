BEGIN;

-- Both breakfast choices consume the same ready portion. The 4-egg
-- choice additionally reserves one raw egg per portion.
ALTER TABLE umma_private.cafe_stock_pieces DROP CONSTRAINT cafe_stock_pieces_pieces_per_portion_check,
  ADD CHECK (pieces_per_portion IN (1, 4));

WITH variant AS (
  INSERT INTO public.products(category_id, sku, product_type, name_ru, name_en, name_vi,
    description_ru, description_en, description_vi, price_vnd, image_url, sort_order, is_active)
  SELECT category_id, 'UMMA-CAFE-FRIED-EGGS-EXTRA', 'cafe',
    'Яичница из четырёх яиц', 'Sunny-side-up eggs (4 eggs)', 'Trứng ốp la (4 quả)',
    'Четыре яйца, жаренные глазуньей.', 'Four eggs fried sunny-side up.', 'Bốn quả trứng chiên ốp la.',
    price_vnd+10000, image_url, sort_order, is_active
  FROM public.products WHERE sku='UMMA-CAFE-FRIED-EGGS'
  RETURNING id
)
INSERT INTO umma_private.cafe_stock_pieces(piece_product_id,portion_product_id,pieces_per_portion)
SELECT variant.id,p.id,1 FROM variant CROSS JOIN public.products p
WHERE p.sku='UMMA-CAFE-FRIED-EGGS';

-- Only the manti variants mirror raw portion counts into the staff catalog.
-- Extra-egg availability is computed in the public checkout catalog below.
DO $$
DECLARE source text;
BEGIN
  SELECT pg_get_functiondef('umma_private.cafe_sync_piece_inventory()'::regprocedure) INTO source;
  IF strpos(source,'WHERE portion_product_id=NEW.product_id;')=0 THEN
    RAISE EXCEPTION 'Expected cafe stock sync routine';
  END IF;
  EXECUTE replace(source,'WHERE portion_product_id=NEW.product_id;',
    'WHERE portion_product_id=NEW.product_id AND pieces_per_portion=4;');
END
$$;

CREATE OR REPLACE FUNCTION umma_private.cafe_stock_piece_count(p_product uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT pieces_per_portion FROM umma_private.cafe_stock_pieces
  WHERE portion_product_id=p_product AND pieces_per_portion=4
$$;

CREATE FUNCTION umma_private.cafe_sync_extra_egg_product()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  UPDATE public.products AS variant
  SET price_vnd=NEW.price_vnd+10000, is_active=NEW.is_active AND NOT NEW.catalog_preview,
    image_url=NEW.image_url, updated_at=now()
  WHERE variant.sku='UMMA-CAFE-FRIED-EGGS-EXTRA';
  RETURN NEW;
END
$$;

CREATE TRIGGER cafe_sync_extra_egg_product
AFTER UPDATE OF price_vnd,is_active,catalog_preview,image_url ON public.products
FOR EACH ROW WHEN (NEW.sku='UMMA-CAFE-FRIED-EGGS')
EXECUTE FUNCTION umma_private.cafe_sync_extra_egg_product();

CREATE FUNCTION umma_private.cafe_extra_egg_catalog(p_location uuid, p_base uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path TO '' AS $$
  SELECT jsonb_build_object('variantOf',base.id,
    'available',CASE WHEN base.is_active AND NOT base.catalog_preview AND base.price_vnd>0
      AND i.ready_stock_confirmed AND i.ready_stock_state='ready' AND i.is_available
      THEN floor(greatest(0,least(i.quantity-i.reserved_quantity,
        coalesce(b.quantity_on_hand-b.quantity_reserved,0))))::integer ELSE 0 END)
  FROM public.products base
  LEFT JOIN public.inventory i ON i.location_id=p_location AND i.product_id=base.id
  LEFT JOIN public.stock_items s ON s.sku='UMMA-CAFE-STOCK-EGGS' AND s.is_active AND s.base_unit='pcs'
  LEFT JOIN public.stock_balances b ON b.location_id=p_location AND b.stock_item_id=s.id
  WHERE base.id=p_base
$$;

DO $$
DECLARE source text;
DECLARE anchor constant text := 'SELECT value AS row, position FROM jsonb_array_elements(result)';
BEGIN
  SELECT pg_get_functiondef('public.cafe_ready_catalog(uuid)'::regprocedure) INTO source;
  IF strpos(source,anchor)=0 OR strpos(source,'AS existing(value,position)')=0 THEN
    RAISE EXCEPTION 'Expected cafe checkout catalog';
  END IF;
  source:=replace(source,anchor,$patch$
    SELECT value || CASE WHEN v.piece_product_id IS NULL THEN '{}'::jsonb
      ELSE umma_private.cafe_extra_egg_catalog(p_location,v.portion_product_id) END AS row, position
    FROM jsonb_array_elements(result)
$patch$);
  EXECUTE replace(source,'AS existing(value,position)', $patch$AS existing(value,position)
    LEFT JOIN umma_private.cafe_stock_pieces v ON v.piece_product_id=(value->>'id')::uuid
      AND v.pieces_per_portion=1
$patch$);
END
$$;

CREATE FUNCTION umma_private.cafe_reserve_extra_egg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=NEW.product_id
    AND sku='UMMA-CAFE-FRIED-EGGS-EXTRA') THEN RETURN NEW; END IF;

  UPDATE public.stock_balances b
  SET quantity_reserved=b.quantity_reserved+NEW.quantity, updated_at=now()
  FROM public.stock_items s, public.cafe_orders o
  WHERE o.id=NEW.order_id AND b.location_id=o.location_id AND b.stock_item_id=s.id
    AND s.sku='UMMA-CAFE-STOCK-EGGS' AND s.is_active AND s.base_unit='pcs'
    AND b.quantity_on_hand-b.quantity_reserved>=NEW.quantity AND NEW.ready_stock_state='reserved'
  RETURNING b.stock_item_id INTO NEW.accounting_stock_item_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: extra egg'; END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER zz_cafe_reserve_extra_egg
BEFORE INSERT ON public.cafe_order_items FOR EACH ROW
EXECUTE FUNCTION umma_private.cafe_reserve_extra_egg();

CREATE FUNCTION umma_private.cafe_settle_extra_egg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE balance public.stock_balances%ROWTYPE;
DECLARE sold boolean := NEW.ready_stock_state='sold';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.products WHERE id=OLD.product_id
    AND sku='UMMA-CAFE-FRIED-EGGS-EXTRA') THEN RETURN NEW; END IF;

  UPDATE public.stock_balances b
  SET quantity_reserved=b.quantity_reserved-OLD.quantity,
    quantity_on_hand=b.quantity_on_hand-CASE WHEN sold THEN OLD.quantity ELSE 0 END,
    updated_at=now()
  FROM public.cafe_orders o
  WHERE o.id=OLD.order_id AND b.location_id=o.location_id AND b.stock_item_id=OLD.accounting_stock_item_id
    AND b.quantity_reserved>=OLD.quantity AND b.quantity_on_hand>=OLD.quantity
  RETURNING b.* INTO balance;
  IF NOT FOUND THEN RAISE EXCEPTION 'Extra egg reservation mismatch'; END IF;
  IF sold THEN
    INSERT INTO public.stock_movements(location_id,stock_item_id,movement_type,quantity_delta,
      unit_cost_vnd,source_type,source_id,note)
    VALUES(balance.location_id,balance.stock_item_id,'sale_out',-OLD.quantity,
      balance.average_unit_cost_vnd,'order',OLD.order_id,'Дополнительное яйцо к яичнице');
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cafe_settle_extra_egg
AFTER UPDATE OF ready_stock_state ON public.cafe_order_items FOR EACH ROW
WHEN (OLD.accounting_stock_item_id IS NOT NULL AND OLD.ready_stock_state='reserved'
  AND NEW.ready_stock_state IN ('sold','released'))
EXECUTE FUNCTION umma_private.cafe_settle_extra_egg();

-- The counter's separate write-off flow has no ingredient reservation.
CREATE FUNCTION umma_private.cafe_guard_extra_egg_issue()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.products WHERE id=NEW.product_id
    AND sku='UMMA-CAFE-FRIED-EGGS-EXTRA') THEN
    RAISE EXCEPTION 'Добавка к яичнице оформляется через заказ';
  END IF;
  RETURN NEW;
END
$$;

CREATE TRIGGER cafe_guard_extra_egg_issue
BEFORE INSERT ON public.cafe_counter_issue_items FOR EACH ROW
EXECUTE FUNCTION umma_private.cafe_guard_extra_egg_issue();

REVOKE ALL ON FUNCTION umma_private.cafe_sync_extra_egg_product(),
  umma_private.cafe_extra_egg_catalog(uuid,uuid), umma_private.cafe_reserve_extra_egg(),
  umma_private.cafe_settle_extra_egg(), umma_private.cafe_guard_extra_egg_issue()
FROM PUBLIC, anon, authenticated;

COMMIT;
