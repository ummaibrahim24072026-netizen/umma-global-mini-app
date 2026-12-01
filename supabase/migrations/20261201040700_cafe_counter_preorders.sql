CREATE OR REPLACE FUNCTION public.create_cafe_staff_order(p_staff_telegram_id bigint, p_location_id uuid, p_items jsonb, p_order_type text, p_customer_name text DEFAULT NULL::text, p_customer_phone text DEFAULT NULL::text, p_delivery_address text DEFAULT NULL::text, p_payment_method text DEFAULT 'cash'::text, p_customer_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user public.telegram_users%rowtype;
  v_location public.locations%rowtype;
  v_staff_role text;
  v_order public.cafe_orders%rowtype;
  v_item jsonb;
  v_product public.products%rowtype;
  v_quantity integer;
  v_subtotal integer:=0;
  v_item_count integer:=0;
  v_has_preorder boolean;
begin
  if p_staff_telegram_id is null or p_staff_telegram_id<=0 then raise exception 'Invalid staff'; end if;
  if p_order_type not in ('pickup','delivery','dine_in') then raise exception 'Invalid order type'; end if;
  if p_payment_method not in ('cash','qr','bank_transfer','card') then raise exception 'Invalid payment method'; end if;
  if p_order_type='delivery' and nullif(trim(p_delivery_address),'') is null then raise exception 'Delivery address is required'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>50 then raise exception 'Invalid order items'; end if;
  select * into v_user from public.telegram_users where telegram_id=p_staff_telegram_id and is_active=true;
  if not found or v_user.role not in ('super_admin','admin','employee') then raise exception 'Staff access denied'; end if;
  select * into v_location from public.locations where id=p_location_id and is_active=true and location_type in ('cafe','restaurant');
  if not found then raise exception 'Cafe location not found or inactive'; end if;
  if v_user.role<>'super_admin' then
    select staff_role into v_staff_role from public.cafe_staff where telegram_id=p_staff_telegram_id and location_id=p_location_id and is_active=true;
    if not found or v_staff_role not in ('manager','waiter','cashier','kitchen') then raise exception 'Staff cannot create orders'; end if;
  end if;
  v_has_preorder := exists (
    select 1 from jsonb_array_elements(p_items) as item
    where nullif(item->>'planRevision','') is not null
  );
  if v_has_preorder then
    if not v_location.ready_stock_enabled then raise exception 'READY_STOCK_UNAVAILABLE: future batch'; end if;
    if v_user.role<>'super_admin' and not exists (
      select 1 from public.cafe_staff
      where telegram_id=p_staff_telegram_id and location_id=p_location_id and is_active
        and can_accept_payments and staff_role in ('manager','waiter','cashier','kitchen')
    ) then raise exception 'Staff cannot create orders from a planned batch'; end if;
    -- Share the same lock as guest checkout and batch completion.
    perform pg_advisory_xact_lock(hashtextextended('preorder:'||p_location_id,0));
  end if;
  insert into public.cafe_orders(customer_telegram_id,created_by_telegram_id,created_via,location_id,order_type,payment_method,customer_name,customer_phone,delivery_address,customer_note,preorder_waiting)
  values(null,p_staff_telegram_id,'staff',p_location_id,p_order_type,coalesce(nullif(p_payment_method,''),'cash'),coalesce(nullif(trim(p_customer_name),''),'Гость'),nullif(trim(p_customer_phone),''),nullif(trim(p_delivery_address),''),concat_ws(E'\\n',nullif(trim(p_customer_note),''),'Оформил сотрудник кафе'),v_has_preorder)
  returning * into v_order;
  for v_item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item)<>'object' or not(v_item?'productId') or not(v_item?'quantity') then raise exception 'Invalid item'; end if;
    v_quantity:=(v_item->>'quantity')::integer;
    if v_quantity<1 or v_quantity>99 then raise exception 'Invalid item quantity'; end if;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid and product_type='cafe' and is_active=true;
    if not found then raise exception 'Product not found or unavailable'; end if;
    if nullif(v_item->>'planRevision','') is not null and (v_product.catalog_preview or coalesce(v_product.price_vnd,0)<=0) then
      raise exception 'READY_STOCK_UNAVAILABLE: future batch';
    end if;
    v_product.price_vnd:=umma_private.cafe_combo_checkout_price(v_order.location_id,v_product.id,v_product.price_vnd,v_item);
   insert into public.cafe_order_items(order_id,product_id,product_name_ru,product_name_vi,product_name_en,quantity, combo_selection, unit_price_vnd, preorder_batch_revision)
    values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_quantity,v_item->'comboSelection',v_product.price_vnd,nullif(v_item->>'planRevision','')::uuid);
    v_subtotal:=v_subtotal+v_product.price_vnd*v_quantity; v_item_count:=v_item_count+1;
  end loop;
  if v_item_count<1 then raise exception 'Order has no items'; end if;
  update public.cafe_orders set subtotal_vnd=v_subtotal,total_vnd=v_subtotal,updated_at=now() where id=v_order.id returning * into v_order;
  insert into public.cafe_order_events(order_id,actor_telegram_id,from_status,to_status,note) values(v_order.id,p_staff_telegram_id,null,'pending','Order created by cafe staff');
  return jsonb_build_object('ok',true,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'status',v_order.status,'orderType',v_order.order_type,'subtotalVnd',v_order.subtotal_vnd,'totalVnd',v_order.total_vnd,'createdAt',v_order.created_at,'preorderWaiting',v_order.preorder_waiting,'preorderExpectedAt',v_order.preorder_expected_at));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.cafe_self_service_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.requires_prepayment := (NEW.source_module='cafe' AND NEW.created_via='staff' AND NEW.preorder_waiting)
    OR (NEW.source_module='cafe' AND NEW.payment_method='bank_transfer' AND NEW.created_via='customer' AND NEW.customer_telegram_id IS NULL) OR (NEW.source_module='cafe' AND NEW.order_type='delivery' AND NEW.payment_timing<>'on_delivery' AND NEW.created_via='customer' AND NEW.customer_telegram_id IS NULL) OR NEW.source_module='cafe' AND NEW.order_type IN ('pickup','dine_in')
    AND coalesce((SELECT self_service_enabled FROM public.locations WHERE id=NEW.location_id),false);
  IF NEW.requires_prepayment THEN
   NEW.payment_timing:='now';
   IF NEW.payment_status<>'paid' AND NEW.status NOT IN ('pending','cancelled') THEN
    RAISE EXCEPTION 'SELF_SERVICE_PAYMENT_REQUIRED';
   END IF;
  END IF;
  RETURN NEW;
 END IF;
 -- The requirement belongs to the order and cannot be cleared by changing its type.
 NEW.requires_prepayment:=OLD.requires_prepayment OR (NEW.requires_prepayment AND NEW.source_module='cafe' AND NEW.created_via='staff'
   AND NEW.customer_telegram_id IS NULL AND NEW.order_type='delivery' AND NEW.dispatch_mode IN ('manual','nearest')
   AND OLD.dispatch_mode<>'manual' AND OLD.status='pending' AND NEW.payment_timing='now');
 IF NOT NEW.requires_prepayment THEN RETURN NEW; END IF;
 IF NOT NEW.preorder_waiting AND OLD.payment_status<>'paid' AND NEW.payment_status='paid' AND OLD.status='pending' AND NEW.status='pending' THEN

  IF NEW.customer_telegram_id IS NULL THEN
   NEW.status:='confirmed';
   NEW.accepted_by_telegram_id:=NULL;
   NEW.accepted_at:=NULL;
   NEW.confirmed_at:=coalesce(NEW.confirmed_at,now());
   RETURN NEW;
  END IF;
  NEW.status:='preparing';

  NEW.accepted_by_telegram_id:=NEW.paid_by_telegram_id;
  NEW.accepted_at:=coalesce(NEW.accepted_at,now());
  NEW.confirmed_at:=coalesce(NEW.confirmed_at,now());
 END IF;
 IF NEW.status IS DISTINCT FROM OLD.status AND NEW.status IN ('confirmed','preparing','ready','completed') AND NEW.payment_status<>'paid' THEN
  RAISE EXCEPTION 'SELF_SERVICE_PAYMENT_REQUIRED';
 END IF;
 RETURN NEW;
END $function$
;
