-- Match guest order quantities to the ready-stock range; reservation trigger remains authoritative.
ALTER TABLE public.cafe_order_items DROP CONSTRAINT cafe_order_items_quantity_check, ADD CONSTRAINT cafe_order_items_quantity_check CHECK (quantity BETWEEN 1 AND 99999);

CREATE OR REPLACE FUNCTION public.submit_cafe_guest_order_v2(p_request_key uuid, p_ip_hash text, p_location_id uuid, p_items jsonb, p_customer_name text, p_customer_phone text, p_source text, p_table_number text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_order public.cafe_orders%rowtype; v_item jsonb; v_product public.products%rowtype; v_qty int; v_total int:=0; v_old uuid; v_count int; v_table text:=nullif(trim(p_table_number),'');
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Access denied'; end if;
 if p_request_key is null or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request'; end if;
 if length(coalesce(p_customer_name,''))>100 or length(coalesce(p_customer_phone,''))>32 or length(coalesce(p_source,''))>80 then raise exception 'Invalid customer data'; end if;
 if nullif(trim(p_customer_phone),'') is not null and p_customer_phone !~ '^[+0-9 ()-]{8,32}$' then raise exception 'Invalid phone'; end if;
 if v_table is not null and v_table !~ '^[1-6]$' then raise exception 'Invalid table'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Invalid items'; end if;
 if not exists(select 1 from public.locations where id=p_location_id and is_active and location_type in ('cafe','restaurant')) then raise exception 'Cafe unavailable'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_ip_hash,0));
 select count(*) into v_count from umma_private.public_guest_requests where ip_hash=p_ip_hash and created_at>now()-interval '1 hour';
 select order_id into v_old from umma_private.public_guest_requests where request_key=p_request_key;
 if v_old is not null then
   select * into v_order from public.cafe_orders where id=v_old;
   return jsonb_build_object('ok',true,'replayed',true,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd));
 end if;
 if v_count>=5 then raise exception 'Too many requests. Contact cafe'; end if;
 insert into umma_private.public_guest_requests(request_key,ip_hash) values(p_request_key,p_ip_hash);
 insert into public.cafe_orders(location_id,order_type,payment_method,payment_status,customer_name,customer_phone,customer_note,created_via)
 values(p_location_id,case when v_table is null then 'pickup' else 'dine_in' end,'cash','pending',case when v_table is not null then 'Стол №'||v_table else left(coalesce(nullif(trim(p_customer_name),''),'Гость'),100) end,nullif(trim(p_customer_phone),''),left(concat_ws(E'\n',case when v_table is not null and nullif(trim(p_customer_name),'') is not null then 'Гость: '||trim(p_customer_name) end,'QR · '||coalesce(p_source,'')),250),'customer')
 returning * into v_order;
 for v_item in select value from jsonb_array_elements(p_items) loop
   if v_item->>'productId' is null or v_item->>'quantity' is null or jsonb_typeof(v_item)<>'object' or (v_item->>'productId') !~ '^[0-9a-f-]{36}$' or (v_item->>'quantity') !~ '^[0-9]{1,5}$' then raise exception 'Invalid item'; end if;
   v_qty:=(v_item->>'quantity')::int;
   if v_qty not between 1 and 99999 then raise exception 'Invalid quantity'; end if;
   -- A stock-unmanaged or paused site has only the catalog's fallback capacity.
   if v_qty>99 and (umma_private.cafe_stock_checks_paused(p_location_id) or (not (select ready_stock_enabled from public.locations where id=p_location_id) and not coalesce((select inventory_control_enabled from public.umma_runtime_settings where id=true),false))) then raise exception 'Invalid quantity'; end if;
   select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active and product_type='cafe' and catalog_preview=false and price_vnd>0;
   if not found then raise exception 'Product unavailable'; end if;
   insert into public.cafe_order_items(order_id,product_id,product_name_ru,product_name_vi,product_name_en,quantity,unit_price_vnd)
   values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_qty,v_product.price_vnd);
   v_total:=v_total+v_qty*v_product.price_vnd;
 end loop;
 update public.cafe_orders set subtotal_vnd=v_total,total_vnd=v_total where id=v_order.id returning * into v_order;
 update umma_private.public_guest_requests set order_id=v_order.id where request_key=p_request_key;
 return jsonb_build_object('ok',true,'replayed',false,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd));
end $function$;

CREATE OR REPLACE FUNCTION public.submit_cafe_guest_order_v3(p_request_key uuid, p_ip_hash text, p_location_id uuid, p_items jsonb, p_customer_name text, p_customer_phone text, p_source text, p_table_number text, p_payment_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_order public.cafe_orders%rowtype; v_item jsonb; v_product public.products%rowtype; v_qty int; v_total int:=0; v_old uuid; v_count int; v_table text:=nullif(trim(p_table_number),'');
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Access denied'; end if;
 if p_payment_method is null or p_payment_method not in ('cash','qr','bank_transfer') then raise exception 'Invalid payment method'; end if;
 if p_request_key is null or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request'; end if;
 if length(coalesce(p_customer_name,''))>100 or length(coalesce(p_customer_phone,''))>32 or length(coalesce(p_source,''))>80 then raise exception 'Invalid customer data'; end if;
 if nullif(trim(p_customer_phone),'') is not null and p_customer_phone !~ '^[+0-9 ()-]{8,32}$' then raise exception 'Invalid phone'; end if;
 if v_table is not null and v_table<>'dine_in' and v_table !~ '^[1-6]$' then raise exception 'Invalid table'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Invalid items'; end if;
 if not exists(select 1 from public.locations where id=p_location_id and is_active and location_type in ('cafe','restaurant')) then raise exception 'Cafe unavailable'; end if;
 perform pg_advisory_xact_lock(hashtextextended('preorder:'||p_location_id,0));
 if (select count(*) from jsonb_array_elements(p_items))<>(select count(distinct (value->>'productId',value->'comboSelection')) from jsonb_array_elements(p_items)) then raise exception 'Выберите для каждого блюда одну партию';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_ip_hash,0));
 select count(*) into v_count from umma_private.public_guest_requests where ip_hash=p_ip_hash and created_at>now()-interval '1 hour';
 select order_id into v_old from umma_private.public_guest_requests where request_key=p_request_key;
 if v_old is not null then
   select * into v_order from public.cafe_orders where id=v_old;
   return jsonb_build_object('ok',true,'replayed',true,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd,'paymentMethod',v_order.payment_method,'paymentStatus',v_order.payment_status,'status',v_order.status,'preorderWaiting',v_order.preorder_waiting,'preorderExpectedAt',v_order.preorder_expected_at));
 end if;
 -- Unlimited independent orders; request-key idempotency remains enabled.
 insert into umma_private.public_guest_requests(request_key,ip_hash) values(p_request_key,p_ip_hash);
 insert into public.cafe_orders(location_id,order_type,payment_method,payment_status,customer_name,customer_phone,customer_note,created_via)
 values(p_location_id,case when v_table is null then 'pickup' else 'dine_in' end,p_payment_method,'pending',case when v_table is not null and v_table<>'dine_in' then 'Стол №'||v_table else left(coalesce(nullif(trim(p_customer_name),''),'Гость'),100) end,nullif(trim(p_customer_phone),''),left(concat_ws(E'\n',case when v_table is not null and nullif(trim(p_customer_name),'') is not null then 'Гость: '||trim(p_customer_name) end,'Web · '||coalesce(p_source,'')),250),'customer')
 returning * into v_order;
 update public.cafe_orders set preorder_waiting=exists(select 1 from jsonb_array_elements(p_items) x where nullif(x->>'planRevision','') is not null),preorder_expected_at=(select max(i.planned_ready_at) from jsonb_array_elements(p_items) x join public.inventory i on i.product_id=(x->>'productId')::uuid and i.location_id=p_location_id and i.plan_revision=nullif(x->>'planRevision','')::uuid) where id=v_order.id returning * into v_order;
 for v_item in select value from jsonb_array_elements(p_items) loop
   if v_item->>'productId' is null or v_item->>'quantity' is null or jsonb_typeof(v_item)<>'object' or (v_item->>'productId') !~ '^[0-9a-f-]{36}$' or (v_item->>'quantity') !~ '^[0-9]{1,5}$' then raise exception 'Invalid item'; end if;
   v_qty:=(v_item->>'quantity')::int;
   if v_qty not between 1 and 99999 then raise exception 'Invalid quantity'; end if;
   -- A stock-unmanaged or paused site has only the catalog's fallback capacity.
   if v_qty>99 and (umma_private.cafe_stock_checks_paused(p_location_id) or (not (select ready_stock_enabled from public.locations where id=p_location_id) and not coalesce((select inventory_control_enabled from public.umma_runtime_settings where id=true),false))) then raise exception 'Invalid quantity'; end if;
   select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active and product_type='cafe' and catalog_preview=false and price_vnd>0;
   if not found then raise exception 'Product unavailable'; end if;
   v_product.price_vnd:=umma_private.cafe_combo_checkout_price(p_location_id,v_product.id,v_product.price_vnd,v_item);
   insert into public.cafe_order_items(order_id,product_id,product_name_ru,product_name_vi,product_name_en,quantity, combo_selection, unit_price_vnd,preorder_batch_revision)
   values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_qty,v_item->'comboSelection',v_product.price_vnd,nullif(v_item->>'planRevision','')::uuid);
   v_total:=v_total+v_qty*v_product.price_vnd;
 end loop;
 update public.cafe_orders set subtotal_vnd=v_total,total_vnd=v_total where id=v_order.id returning * into v_order;
 update umma_private.public_guest_requests set order_id=v_order.id where request_key=p_request_key;
 return jsonb_build_object('ok',true,'replayed',false,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd,'paymentMethod',v_order.payment_method,'paymentStatus',v_order.payment_status,'status',v_order.status,'preorderWaiting',v_order.preorder_waiting,'preorderExpectedAt',v_order.preorder_expected_at));
end $function$;

CREATE OR REPLACE FUNCTION public.submit_cafe_guest_delivery_v4(p_request_key uuid, p_ip_hash text, p_location_id uuid, p_items jsonb, p_customer_name text, p_customer_phone text, p_source text, p_table_number text, p_payment_method text, p_address text, p_lat double precision, p_lng double precision, p_token_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_order public.cafe_orders%rowtype; v_item jsonb; v_product public.products%rowtype; v_qty int; v_total int:=0; v_old uuid; v_count int; v_green_key uuid:=p_request_key; v_green_quote umma_private.cafe_green_quote_requests%ROWTYPE; v_table text:=nullif(trim(p_table_number),'');
begin
 if auth.role() is distinct from 'service_role' then raise exception 'Access denied'; end if;
 if length(trim(coalesce(p_address,''))) not between 8 and 250 or position('Точка доставки:' in p_address)>0 or p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 or (not public.cafe_delivery_zone_contains((select delivery_zone from public.locations where id=p_location_id),p_lat,p_lng) and not public.cafe_grab_cod_available(p_location_id)) or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid delivery point'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_request_key::text,0));
 if p_payment_method is null or p_payment_method not in ('cash','cash_at_counter','qr','bank_transfer') then raise exception 'Invalid payment method'; end if;
 if p_request_key is null or p_ip_hash is null or p_ip_hash !~ '^[a-f0-9]{64}$' then raise exception 'Invalid request'; end if;
 if length(coalesce(p_customer_name,''))>100 or length(coalesce(p_customer_phone,''))>32 or length(coalesce(p_source,''))>80 then raise exception 'Invalid customer data'; end if;
 if nullif(trim(p_customer_phone),'') is not null and p_customer_phone !~ '^[+0-9 ()-]{8,32}$' then raise exception 'Invalid phone'; end if;
 if v_table is not null and v_table !~ '^[1-6]$' then raise exception 'Invalid table'; end if;
 if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items) not between 1 and 25 then raise exception 'Invalid items'; end if;
 if not exists(select 1 from public.locations where id=p_location_id and is_active and location_type in ('cafe','restaurant')) then raise exception 'Cafe unavailable'; end if;
 perform pg_advisory_xact_lock(hashtextextended('preorder:'||p_location_id,0));
 if (select count(*) from jsonb_array_elements(p_items))<>(select count(distinct (value->>'productId',value->'comboSelection')) from jsonb_array_elements(p_items)) then raise exception 'Выберите для каждого блюда одну партию';end if;
 perform pg_advisory_xact_lock(hashtextextended(p_ip_hash,0));
 select count(*) into v_count from umma_private.public_guest_requests where ip_hash=p_ip_hash and created_at>now()-interval '1 hour';
 select order_id into v_old from umma_private.public_guest_requests where request_key=p_request_key;
 if v_old is not null then
   select * into v_order from public.cafe_orders where id=v_old;
   if v_order.order_type<>'delivery' or not exists(select 1 from public.umma_guest_delivery_grants where order_id=v_order.id and token_hash=p_token_hash) then raise exception 'Request key mismatch'; end if;
   return jsonb_build_object('ok',true,'replayed',true,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd,'paymentMethod',v_order.payment_method,'paymentStatus',v_order.payment_status,'status',v_order.status,'preorderWaiting',v_order.preorder_waiting,'preorderExpectedAt',v_order.preorder_expected_at,'orderType',v_order.order_type,'deliveryStatus',v_order.delivery_status));
 end if;
 -- Unlimited independent orders; request-key idempotency remains enabled.
 
 if p_payment_method='cash' and not public.cafe_grab_cod_available(p_location_id) then raise exception 'GRAB_COD_UNAVAILABLE'; end if;
 
 if current_setting('umma.assortment_checkout',true)=p_request_key::text then
   if coalesce(current_setting('umma.green_quote_key',true),'') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then raise exception 'GREEN_QUOTE_REQUIRED'; end if;
   v_green_key:=current_setting('umma.green_quote_key',true)::uuid;
 end if;
 select * into v_green_quote from umma_private.cafe_green_quote_requests where request_key=v_green_key for update;
 if not found or v_green_quote.confirmed_at is null or v_green_quote.used_order_id is not null
 or v_green_quote.expires_at<=clock_timestamp() or v_green_quote.location_id<>p_location_id
 or v_green_quote.address<>trim(p_address) or v_green_quote.latitude<>p_lat or v_green_quote.longitude<>p_lng
 then raise exception 'GREEN_QUOTE_REQUIRED';end if;
 if not public.cafe_delivery_zone_contains((select delivery_zone from public.locations where id=p_location_id),p_lat,p_lng) and v_green_quote.grab_service_id is null then raise exception 'GREEN_QUOTE_REQUIRED'; end if;
     if p_payment_method='cash' and v_green_quote.grab_service_id is null then raise exception 'GRAB_COD_UNAVAILABLE'; end if;
 insert into umma_private.public_guest_requests(request_key,ip_hash) values(p_request_key,p_ip_hash);
 insert into public.cafe_orders(location_id,order_type,payment_method,payment_status,customer_name,customer_phone,customer_note,created_via,delivery_address,payment_timing,dispatch_mode,delivery_fee_vnd,green_sm_stage)
 values(p_location_id,'delivery',case when p_payment_method='cash_at_counter' then 'cash' else p_payment_method end,'pending',case when v_table is not null then 'Стол №'||v_table else left(coalesce(nullif(trim(p_customer_name),''),'Гость'),100) end,nullif(trim(p_customer_phone),''),left(concat_ws(E'\n',case when v_table is not null and nullif(trim(p_customer_name),'') is not null then 'Гость: '||trim(p_customer_name) end,'Web · '||coalesce(p_source,'')),250),'customer',trim(p_address)||E'\nТочка доставки: '||p_lat::text||','||p_lng::text,case when p_payment_method='cash' then 'on_delivery' else 'now' end,'manual',0,case when p_payment_method='cash' then null else 'awaiting' end)
 returning * into v_order;
 update public.cafe_orders set preorder_waiting=exists(select 1 from jsonb_array_elements(p_items) x where nullif(x->>'planRevision','') is not null),preorder_expected_at=(select max(i.planned_ready_at) from jsonb_array_elements(p_items) x join public.inventory i on i.product_id=(x->>'productId')::uuid and i.location_id=p_location_id and i.plan_revision=nullif(x->>'planRevision','')::uuid) where id=v_order.id returning * into v_order;
 for v_item in select value from jsonb_array_elements(p_items) loop
   if v_item->>'productId' is null or v_item->>'quantity' is null or jsonb_typeof(v_item)<>'object' or (v_item->>'productId') !~ '^[0-9a-f-]{36}$' or (v_item->>'quantity') !~ '^[0-9]{1,5}$' then raise exception 'Invalid item'; end if;
   v_qty:=(v_item->>'quantity')::int;
   if v_qty not between 1 and 99999 then raise exception 'Invalid quantity'; end if;
   -- A stock-unmanaged or paused site has only the catalog's fallback capacity.
   if v_qty>99 and (umma_private.cafe_stock_checks_paused(p_location_id) or (not (select ready_stock_enabled from public.locations where id=p_location_id) and not coalesce((select inventory_control_enabled from public.umma_runtime_settings where id=true),false))) then raise exception 'Invalid quantity'; end if;
   select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active and product_type='cafe' and catalog_preview=false and price_vnd>0;
   if not found then raise exception 'Product unavailable'; end if;
   v_product.price_vnd:=umma_private.cafe_combo_checkout_price(p_location_id,v_product.id,v_product.price_vnd,v_item);
   insert into public.cafe_order_items(order_id,product_id,product_name_ru,product_name_vi,product_name_en,quantity, combo_selection, unit_price_vnd,preorder_batch_revision)
   values(v_order.id,v_product.id,v_product.name_ru,v_product.name_vi,v_product.name_en,v_qty,v_item->'comboSelection',v_product.price_vnd,nullif(v_item->>'planRevision','')::uuid);
   v_total:=v_total+v_qty*v_product.price_vnd;
 end loop;

 update public.cafe_orders
 set subtotal_vnd=v_total,
     delivery_fee_vnd=fee.amount,
     total_vnd=v_total+fee.amount
 from (select v_green_quote.customer_fee_vnd as amount) fee
 where cafe_orders.id=v_order.id
 returning cafe_orders.* into v_order;

 insert into public.umma_guest_delivery_grants(order_id,token_hash) values(v_order.id,p_token_hash);
 insert into public.cafe_order_events(order_id,to_status,note) values(v_order.id,'pending','Guest web delivery');
 -- Green SM is booked by the cafe outside UMMA.
 update umma_private.public_guest_requests set order_id=v_order.id where request_key=p_request_key; UPDATE umma_private.cafe_green_quote_requests SET used_order_id=v_order.id WHERE request_key=v_green_key;
 return jsonb_build_object('ok',true,'replayed',false,'order',jsonb_build_object('id',v_order.id,'orderNumber',v_order.order_number,'totalVnd',v_order.total_vnd,'paymentMethod',v_order.payment_method,'paymentStatus',v_order.payment_status,'status',v_order.status,'preorderWaiting',v_order.preorder_waiting,'preorderExpectedAt',v_order.preorder_expected_at,'orderType',v_order.order_type,'deliveryStatus',v_order.delivery_status));
end $function$;

CREATE OR REPLACE FUNCTION umma_private.cafe_pancake_topping_choices(p_selection jsonb, p_quantity integer)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO ''
AS $function$
DECLARE
  choices jsonb := p_selection->'pancakeToppings';
BEGIN
  IF jsonb_typeof(p_selection) IS DISTINCT FROM 'object'
     OR p_selection - 'pancakeToppings' <> '{}'::jsonb
     OR jsonb_typeof(choices) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99999
     OR jsonb_array_length(choices) <> p_quantity
     OR EXISTS (
       SELECT 1 FROM jsonb_array_elements(choices) AS entry(value)
       WHERE value NOT IN ('"condensed"'::jsonb, '"honey"'::jsonb, '"sour-cream"'::jsonb)
     ) THEN
    RAISE EXCEPTION 'INVALID_COMBO_SELECTION';
  END IF;
  RETURN ARRAY(SELECT jsonb_array_elements_text(choices));
END;
$function$;
