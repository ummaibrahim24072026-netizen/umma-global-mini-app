BEGIN;

-- Keep existing reservations, plans and combo quantities in their original
-- portion units. A piece SKU is a sales unit backed by the same inventory.
CREATE TABLE umma_private.cafe_stock_pieces (
  piece_product_id uuid PRIMARY KEY REFERENCES public.products(id),
  portion_product_id uuid NOT NULL UNIQUE REFERENCES public.products(id),
  pieces_per_portion integer NOT NULL CHECK (pieces_per_portion = 4),
  CHECK (piece_product_id <> portion_product_id)
);
REVOKE ALL ON umma_private.cafe_stock_pieces FROM PUBLIC, anon, authenticated;

CREATE FUNCTION umma_private.cafe_stock_product(p_product uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce((SELECT portion_product_id FROM umma_private.cafe_stock_pieces
    WHERE piece_product_id=p_product),p_product)
$$;

CREATE FUNCTION umma_private.cafe_stock_factor(p_product uuid)
RETURNS numeric LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT coalesce((SELECT 1::numeric/pieces_per_portion FROM umma_private.cafe_stock_pieces
    WHERE piece_product_id=p_product),1::numeric)
$$;

CREATE FUNCTION umma_private.cafe_stock_piece_count(p_product uuid)
RETURNS integer LANGUAGE sql STABLE SET search_path TO ''
AS $$
  SELECT pieces_per_portion FROM umma_private.cafe_stock_pieces
  WHERE portion_product_id=p_product
$$;

REVOKE ALL ON FUNCTION umma_private.cafe_stock_product(uuid),
  umma_private.cafe_stock_factor(uuid), umma_private.cafe_stock_piece_count(uuid)
  FROM PUBLIC, anon, authenticated;

-- The menu and counter already read inventory. Publish availability in
-- sales units, but always lock and mutate the original portion row.
CREATE FUNCTION umma_private.cafe_sync_piece_inventory()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $$
DECLARE variant umma_private.cafe_stock_pieces%ROWTYPE;
BEGIN
  SELECT * INTO variant FROM umma_private.cafe_stock_pieces WHERE portion_product_id=NEW.product_id;
  IF FOUND THEN
    INSERT INTO public.inventory(product_id,location_id,quantity,reserved_quantity,
      is_available,ready_stock_confirmed,ready_stock_state,updated_at)
    VALUES (variant.piece_product_id,NEW.location_id,
      NEW.quantity*variant.pieces_per_portion,NEW.reserved_quantity*variant.pieces_per_portion,
      NEW.is_available,NEW.ready_stock_confirmed,NEW.ready_stock_state,now())
    ON CONFLICT (product_id,location_id) DO UPDATE
    SET quantity=excluded.quantity,reserved_quantity=excluded.reserved_quantity,
      is_available=excluded.is_available,ready_stock_confirmed=excluded.ready_stock_confirmed,
      ready_stock_state=excluded.ready_stock_state,updated_at=excluded.updated_at;
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION umma_private.cafe_sync_piece_inventory() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER cafe_sync_piece_inventory
  AFTER INSERT OR UPDATE OF quantity,reserved_quantity,is_available,ready_stock_confirmed,ready_stock_state
  ON public.inventory FOR EACH ROW EXECUTE FUNCTION umma_private.cafe_sync_piece_inventory();

WITH variants(sku,name_ru,name_en,name_vi,price_vnd) AS (
  VALUES
    ('UMMA-CAFE-MANTI','Манты с говядиной (1 шт.)','Beef manti (1 pc)','Bánh manti nhân bò (1 cái)',40000),
    ('UMMA-CAFE-MANTI-LAMB','Манты с бараниной (1 шт.)','Lamb manti (1 pc)','Bánh manti nhân cừu (1 cái)',40000),
    ('UMMA-CAFE-MANTI-PUMPKIN','Манты с тыквой (1 шт.)','Pumpkin manti (1 pc)','Bánh manti nhân bí đỏ (1 cái)',30000)
), inserted AS (
  INSERT INTO public.products(category_id,name_ru,name_en,name_vi,product_type,
    price_vnd,weight_value,weight_unit,image_url,sku,sort_order,is_active)
  SELECT p.category_id,v.name_ru,v.name_en,v.name_vi,'cafe',v.price_vnd,
    p.weight_value/4,p.weight_unit,p.image_url,p.sku||'-PIECE',p.sort_order,p.is_active
  FROM variants v JOIN public.products p ON p.sku=v.sku AND p.product_type='cafe'
  RETURNING id,sku
)
INSERT INTO umma_private.cafe_stock_pieces(piece_product_id,portion_product_id,pieces_per_portion)
SELECT i.id,p.id,4 FROM inserted i JOIN public.products p ON p.sku||'-PIECE'=i.sku;

DO $check$
BEGIN
  IF (SELECT count(*) FROM umma_private.cafe_stock_pieces)<>3 THEN
    RAISE EXCEPTION 'The three cafe manti portions are required';
  END IF;
END
$check$;

UPDATE public.inventory i SET quantity=i.quantity
FROM umma_private.cafe_stock_pieces v WHERE i.product_id=v.portion_product_id;

-- Amend the deployed routines in place, preserving their grants and the
-- other checkout, cancellation, write-off and correction rules.
CREATE FUNCTION pg_temp.cafe_stock_patch(source text, old_text text, new_text text)
RETURNS text LANGUAGE plpgsql AS $$
BEGIN
  IF strpos(source,old_text)=0 THEN RAISE EXCEPTION 'Unexpected cafe stock routine: %',old_text; END IF;
  RETURN replace(source,old_text,new_text);
END
$$;

DO $routines$
DECLARE source text;
BEGIN
  SELECT pg_get_functiondef('public.reserve_cafe_inventory_for_order_item()'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$v_combo jsonb; v_component record; v_portions numeric;$old$, $new$v_combo jsonb; v_component record; v_portions numeric; v_stock_product uuid; v_stock_quantity numeric;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$  IF (SELECT ready_stock_enabled FROM public.locations WHERE id=v_location_id) THEN$old$, $new$  v_stock_product:=umma_private.cafe_stock_product(NEW.product_id);
  v_stock_quantity:=NEW.quantity*umma_private.cafe_stock_factor(NEW.product_id);
  IF v_stock_product<>NEW.product_id AND (
    NEW.preorder_batch_revision IS NOT NULL OR
    NOT (SELECT ready_stock_enabled FROM public.locations WHERE id=v_location_id)
  ) THEN
    RAISE EXCEPTION 'READY_STOCK_UNAVAILABLE: %',v_product.name_ru;
  END IF;
  IF (SELECT ready_stock_enabled FROM public.locations WHERE id=v_location_id) THEN$new$);
  source := pg_temp.cafe_stock_patch(source, $old$WHERE product_id=NEW.product_id AND location_id=v_location_id FOR UPDATE;$old$, $new$WHERE product_id=v_stock_product AND location_id=v_location_id FOR UPDATE;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$v_inventory.quantity-v_inventory.reserved_quantity<NEW.quantity$old$, $new$v_inventory.quantity-v_inventory.reserved_quantity<v_stock_quantity$new$);
  source := pg_temp.cafe_stock_patch(source, $old$reserved_quantity=reserved_quantity+NEW.quantity,updated_at=now() WHERE id=v_inventory.id;
    NEW.ready_stock_state:='reserved'$old$, $new$reserved_quantity=reserved_quantity+v_stock_quantity,updated_at=now() WHERE id=v_inventory.id;
    NEW.ready_stock_state:='reserved'$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_ready_settle()'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$SELECT demand.product_id, demand.portions AS quantity$old$, $new$SELECT demand.product_id, demand.portions AS quantity,
      umma_private.cafe_stock_product(demand.product_id) AS stock_product_id,
      demand.portions*umma_private.cafe_stock_factor(demand.product_id) AS stock_quantity$new$);
  source := pg_temp.cafe_stock_patch(source, $old$ORDER BY demand.product_id, line.id$old$, $new$ORDER BY stock_product_id, line.id$new$);
  source := pg_temp.cafe_stock_patch(source, $old$reserved_quantity-item.quantity$old$, $new$reserved_quantity-item.stock_quantity$new$);
  source := pg_temp.cafe_stock_patch(source, $old$WHEN consume THEN item.quantity ELSE 0$old$, $new$WHEN consume THEN item.stock_quantity ELSE 0$new$);
  source := pg_temp.cafe_stock_patch(source, $old$WHERE product_id=item.product_id AND$old$, $new$WHERE product_id=item.stock_product_id AND$new$);
  source := pg_temp.cafe_stock_patch(source, $old$reserved_quantity>=item.quantity AND quantity>=item.quantity$old$, $new$reserved_quantity>=item.stock_quantity AND quantity>=item.stock_quantity$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_counter_issue(bigint,uuid,text,jsonb)'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$stock public.inventory%rowtype;$old$, $new$stock public.inventory%rowtype;
  stock_factor numeric;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$product_id=product.id for update$old$, $new$product_id=umma_private.cafe_stock_product(product.id) for update$new$);
  source := pg_temp.cafe_stock_patch(source, $old$reserve_qty:=least(row_data.quantity,floor(greatest(0,stock.quantity-stock.reserved_quantity))::int);$old$, $new$stock_factor:=umma_private.cafe_stock_factor(product.id);
      reserve_qty:=least(row_data.quantity,floor(greatest(0,stock.quantity-stock.reserved_quantity)/stock_factor)::int);$new$);
  source := pg_temp.cafe_stock_patch(source, $old$coalesce(stock.price_vnd,product.price_vnd,0)$old$, $new$coalesce(CASE WHEN stock.product_id=product.id THEN stock.price_vnd END,product.price_vnd,0)$new$);
  source := pg_temp.cafe_stock_patch(source, $old$reserved_quantity=reserved_quantity+reserve_qty$old$, $new$reserved_quantity=reserved_quantity+reserve_qty*stock_factor$new$);
  source := pg_temp.cafe_stock_patch(source, $old$order by product_id loop$old$, $new$order by umma_private.cafe_stock_product(product_id), product_id loop
      stock_factor:=umma_private.cafe_stock_factor(line.product_id);$new$);
  source := pg_temp.cafe_stock_patch(source, $old$and product_id=line.product_id and is_available$old$, $new$and product_id=umma_private.cafe_stock_product(line.product_id) and is_available$new$);
  source := pg_temp.cafe_stock_patch(source, $old$quantity-reserved_quantity>=reserve_qty;$old$, $new$quantity-reserved_quantity>=reserve_qty*stock_factor;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$set quantity=quantity+line.quantity,updated_at$old$, $new$set quantity=quantity+line.quantity*stock_factor,updated_at$new$);
  source := pg_temp.cafe_stock_patch(source, $old$where location_id=p_location and product_id=line.product_id;$old$, $new$where location_id=p_location and product_id=umma_private.cafe_stock_product(line.product_id);$new$);
  source := pg_temp.cafe_stock_patch(source, $old$set reserved_quantity=reserved_quantity-line.reserved,updated_at$old$, $new$set reserved_quantity=reserved_quantity-line.reserved*stock_factor,updated_at$new$);
  source := pg_temp.cafe_stock_patch(source, $old$and product_id=line.product_id and reserved_quantity>=line.reserved;$old$, $new$and product_id=umma_private.cafe_stock_product(line.product_id) and reserved_quantity>=line.reserved*stock_factor;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$set quantity=quantity-line.quantity,reserved_quantity=reserved_quantity-line.quantity,updated_at$old$, $new$set quantity=quantity-line.quantity*stock_factor,reserved_quantity=reserved_quantity-line.quantity*stock_factor,updated_at$new$);
  source := pg_temp.cafe_stock_patch(source, $old$and product_id=line.product_id and line.reserved=line.quantity$old$, $new$and product_id=umma_private.cafe_stock_product(line.product_id) and line.reserved=line.quantity$new$);
  source := pg_temp.cafe_stock_patch(source, $old$and quantity>=line.quantity and reserved_quantity>=line.quantity;$old$, $new$and quantity>=line.quantity*stock_factor and reserved_quantity>=line.quantity*stock_factor;$new$);
  source := pg_temp.cafe_stock_patch(source, $old$si.linked_product_id=line.product_id$old$, $new$si.linked_product_id=umma_private.cafe_stock_product(line.product_id)$new$);
  source := pg_temp.cafe_stock_patch(source, $old$quantity_on_hand=quantity_on_hand+line.quantity,$old$, $new$quantity_on_hand=quantity_on_hand+line.quantity*stock_factor,$new$);
  source := pg_temp.cafe_stock_patch(source, $old$/(quantity_on_hand+line.quantity),$old$, $new$/(quantity_on_hand+line.quantity*stock_factor),$new$);
  source := pg_temp.cafe_stock_patch(source, $old$'adjustment_in',line.quantity,line.unit_cost_vnd,$old$, $new$'adjustment_in',line.quantity*stock_factor,line.unit_cost_vnd/stock_factor,$new$);
  source := pg_temp.cafe_stock_patch(source, $old$balance.quantity_on_hand-balance.quantity_reserved<line.quantity then$old$, $new$balance.quantity_on_hand-balance.quantity_reserved<line.quantity*stock_factor then$new$);
  source := pg_temp.cafe_stock_patch(source, $old$quantity_on_hand=quantity_on_hand-line.quantity,$old$, $new$quantity_on_hand=quantity_on_hand-line.quantity*stock_factor,$new$);
  source := pg_temp.cafe_stock_patch(source, $old$set unit_cost_vnd=balance.average_unit_cost_vnd$old$, $new$set unit_cost_vnd=balance.average_unit_cost_vnd*stock_factor$new$);
  source := pg_temp.cafe_stock_patch(source, $old$-line.quantity,balance.average_unit_cost_vnd$old$, $new$-line.quantity*stock_factor,balance.average_unit_cost_vnd$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_ready_list(bigint,uuid)'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$'name',p.name_ru,'quantity'$old$, $new$'name',p.name_ru,'piecesPerPortion',umma_private.cafe_stock_piece_count(p.id),'quantity'$new$);
  source := pg_temp.cafe_stock_patch(source, $old$AND NOT p.catalog_preview AND p.price_vnd>0$old$, $new$AND umma_private.cafe_stock_product(p.id)=p.id AND NOT p.catalog_preview AND p.price_vnd>0$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_ready_adjust(bigint,uuid,uuid,text,jsonb)'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$qty numeric; result$old$, $new$qty numeric; pieces integer; result$new$);
  source := pg_temp.cafe_stock_patch(source, $old$  INSERT INTO inventory$old$, $new$  IF umma_private.cafe_stock_product((item->>'productId')::uuid)<>(item->>'productId')::uuid THEN RAISE EXCEPTION 'Введите общий остаток мантов в разделе «Порции»'; END IF;
  pieces:=umma_private.cafe_stock_piece_count((item->>'productId')::uuid);
  INSERT INTO inventory$new$);
  source := pg_temp.cafe_stock_patch(source, $old$   IF (p_mode='add'$old$, $new$   IF item->>'quantityUnit'='piece' THEN
     IF pieces IS NULL OR coalesce(item->>'quantity','')!~ '^[0-9]{1,5}$' THEN RAISE EXCEPTION 'Введите целое количество штук'; END IF;
     qty:=(item->>'quantity')::numeric/pieces;
   ELSE
   IF (p_mode='add'$new$);
  source := pg_temp.cafe_stock_patch(source, $old$   qty:=(item->>'quantity')::numeric;$old$, $new$   qty:=(item->>'quantity')::numeric;
   END IF;$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_ready_plan(bigint,uuid,uuid,text,jsonb)'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$  INSERT INTO inventory$old$, $new$  IF umma_private.cafe_stock_product((item->>'productId')::uuid)<>(item->>'productId')::uuid THEN RAISE EXCEPTION 'Планируйте полные порции мантов'; END IF;
  INSERT INTO inventory$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('public.cafe_owner_correct_order_item(bigint,uuid,uuid,uuid,uuid,text)'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$AND product_id IN (item.product_id, p_replacement)$old$, $new$AND product_id IN (umma_private.cafe_stock_product(item.product_id), umma_private.cafe_stock_product(p_replacement))$new$);
  source := pg_temp.cafe_stock_patch(source, $old$quantity = quantity + item.quantity, updated_at$old$, $new$quantity = quantity + item.quantity*umma_private.cafe_stock_factor(item.product_id), updated_at$new$);
  source := pg_temp.cafe_stock_patch(source, $old$WHERE location_id = order_row.location_id AND product_id = item.product_id;$old$, $new$WHERE location_id = order_row.location_id AND product_id = umma_private.cafe_stock_product(item.product_id);$new$);
  source := pg_temp.cafe_stock_patch(source, $old$quantity = quantity - item.quantity, updated_at$old$, $new$quantity = quantity - item.quantity*umma_private.cafe_stock_factor(replacement.id), updated_at$new$);
  source := pg_temp.cafe_stock_patch(source, $old$WHERE location_id = order_row.location_id AND product_id = replacement.id;$old$, $new$WHERE location_id = order_row.location_id AND product_id = umma_private.cafe_stock_product(replacement.id);$new$);
  source := pg_temp.cafe_stock_patch(source, $old$umma_private.owner_ready_cost_current(order_row.location_id, replacement.id)$old$, $new$umma_private.owner_ready_cost_current(order_row.location_id, umma_private.cafe_stock_product(replacement.id))*umma_private.cafe_stock_factor(replacement.id)$new$);
  EXECUTE source;

  SELECT pg_get_functiondef('umma_private.owner_price_ready_movement()'::regprocedure) INTO source;
  source := pg_temp.cafe_stock_patch(source, $old$begin
$old$, $new$begin
  if umma_private.cafe_stock_product(new.product_id)<>new.product_id then
    if new.movement_type='sold' then
      insert into umma_private.owner_ready_cost(location_id,product_id,unit_cost,quantity,order_id,event_type)
      select new.location_id,new.product_id,cost*umma_private.cafe_stock_factor(new.product_id),new.quantity,new.order_id,'sale'
      from umma_private.owner_ready_cost_current(new.location_id,umma_private.cafe_stock_product(new.product_id)) as cost
      where cost is not null;
    end if;
    return new;
  end if;
$new$);
  EXECUTE source;

END
$routines$;

COMMIT;
