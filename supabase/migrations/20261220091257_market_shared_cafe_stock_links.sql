alter table public.stock_items add column if not exists market_shared_stock_item_id uuid references public.stock_items(id), add column if not exists market_shared_factor numeric;
alter table public.stock_items add constraint stock_items_market_shared_valid check ((market_shared_stock_item_id is null and market_shared_factor is null) or (market_shared_stock_item_id is not null and market_shared_stock_item_id<>id and market_shared_factor>0));
create or replace function public.market_shared_available(p_location uuid,p_item uuid) returns bigint language sql stable set search_path='pg_catalog','public' as $$
select case when s.market_shared_stock_item_id is null then null else floor(greatest(coalesce(b.quantity_on_hand-b.quantity_reserved,0),0)/s.market_shared_factor)::bigint end
from public.stock_items s left join public.stock_balances b on b.stock_item_id=s.market_shared_stock_item_id and b.location_id=p_location where s.id=p_item
$$;
revoke all on function public.market_shared_available(uuid,uuid) from public,anon,authenticated;
grant execute on function public.market_shared_available(uuid,uuid) to service_role;
create or replace function public.market_shared_reservation_guard() returns trigger language plpgsql set search_path='pg_catalog','public' as $$
declare k uuid; loc uuid; factor numeric; delta numeric; bid uuid;
begin
 if tg_op='DELETE' then bid:=old.batch_id;delta:=case when old.state='reserved' then -old.quantity else 0 end;
 elsif tg_op='INSERT' then bid:=new.batch_id;delta:=case when new.state='reserved' then new.quantity else 0 end;
 else
 if new.batch_id<>old.batch_id then
 if exists(select 1 from public.market_batches b join public.market_product_variants v on v.id=b.variant_id join public.stock_items s on s.id=v.stock_item_id where b.id in (new.batch_id,old.batch_id) and s.market_shared_stock_item_id is not null) then raise exception 'Shared reservation batch cannot be changed';end if;
 return null;
 end if;
 bid:=new.batch_id;delta:=(case when new.state='reserved' then new.quantity else 0 end)-(case when old.state='reserved' then old.quantity else 0 end);
 end if;
 if delta=0 then return null; end if;
 select s.market_shared_stock_item_id,s.market_shared_factor,w.location_id into k,factor,loc from public.market_batches b join public.market_product_variants v on v.id=b.variant_id join public.stock_items s on s.id=v.stock_item_id join public.market_warehouses w on w.id=b.warehouse_id where b.id=bid;
 if k is null then return null; end if;
 delta:=delta*factor;
 update public.stock_balances set quantity_reserved=quantity_reserved+delta,updated_at=now() where stock_item_id=k and location_id=loc and quantity_reserved+delta between 0 and quantity_on_hand;
 if not found then raise exception 'Insufficient shared stock or reservation mismatch';end if;
 return null;
end $$;
revoke all on function public.market_shared_reservation_guard() from public,anon,authenticated;
create trigger market_shared_reservation_guard after insert or update or delete on public.market_reservations for each row execute function public.market_shared_reservation_guard();
create or replace function public.market_shared_movement_guard() returns trigger language plpgsql set search_path='pg_catalog','public' as $$
declare k uuid; factor numeric; bal public.stock_balances;
begin
 select market_shared_stock_item_id,market_shared_factor into k,factor from public.stock_items where id=new.stock_item_id;
 if k is null then return new;end if;
 new.note:=concat_ws(' | ',new.note,'UMMA MARKET SKU stock id: '||new.stock_item_id);
 new.stock_item_id:=k;new.quantity_delta:=new.quantity_delta*factor;new.unit_cost_vnd:=new.unit_cost_vnd/factor;
 if new.quantity_delta>0 then
 insert into public.stock_balances(location_id,stock_item_id,quantity_on_hand,quantity_reserved,average_unit_cost_vnd)
 values(new.location_id,k,new.quantity_delta,0,coalesce(new.unit_cost_vnd,0))
 on conflict(location_id,stock_item_id) do update set average_unit_cost_vnd=(public.stock_balances.quantity_on_hand*public.stock_balances.average_unit_cost_vnd+excluded.quantity_on_hand*excluded.average_unit_cost_vnd)/(public.stock_balances.quantity_on_hand+excluded.quantity_on_hand),quantity_on_hand=public.stock_balances.quantity_on_hand+excluded.quantity_on_hand,updated_at=now();
 else
 update public.stock_balances set quantity_on_hand=quantity_on_hand+new.quantity_delta,updated_at=now() where stock_item_id=k and location_id=new.location_id and quantity_on_hand+new.quantity_delta>=quantity_reserved;
 if not found then raise exception 'Insufficient shared stock for market movement';end if;
 end if;
 return new;
end $$;
revoke all on function public.market_shared_movement_guard() from public,anon,authenticated;
create trigger market_shared_movement_guard before insert on public.stock_movements for each row execute function public.market_shared_movement_guard();
CREATE OR REPLACE FUNCTION public.market_sync_balance(p_warehouse uuid, p_variant uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
#variable_conflict use_column
DECLARE loc_ uuid;item_ uuid;qty_ bigint;cost_ bigint;reserved_ bigint;
BEGIN
 SELECT location_id INTO STRICT loc_ FROM public.market_warehouses WHERE id=p_warehouse;
 SELECT stock_item_id INTO STRICT item_ FROM public.market_product_variants WHERE id=p_variant;
 IF EXISTS(SELECT 1 FROM public.stock_items WHERE id=item_ AND market_shared_stock_item_id IS NOT NULL) THEN RETURN; END IF;
 SELECT coalesce(sum(b.raw_quantity),0),coalesce(sum(b.raw_cost_vnd),0),coalesce(sum(b.reserved_raw),0) INTO qty_,cost_,reserved_
 FROM public.market_batches b JOIN public.market_product_variants v ON v.id=b.variant_id JOIN public.market_warehouses w ON w.id=b.warehouse_id WHERE w.location_id=loc_ AND v.stock_item_id=item_;
 SELECT qty_+coalesce(sum(u.quantity),0),cost_+coalesce(sum(u.cost_vnd),0),reserved_+coalesce(sum(u.quantity) FILTER(WHERE u.status='reserved'),0) INTO qty_,cost_,reserved_
 FROM public.market_stock_units u JOIN public.market_batches b ON b.id=u.batch_id JOIN public.market_product_variants v ON v.id=b.variant_id JOIN public.market_warehouses w ON w.id=b.warehouse_id WHERE w.location_id=loc_ AND v.stock_item_id=item_ AND u.status IN ('available','quarantine','reserved');
 PERFORM set_config('umma.market_operation','on',true);
 INSERT INTO public.stock_balances(location_id,stock_item_id,quantity_on_hand,quantity_reserved,average_unit_cost_vnd)
 VALUES(loc_,item_,qty_,reserved_,CASE WHEN qty_>0 THEN cost_::numeric/qty_ ELSE 0 END)
 ON CONFLICT(location_id,stock_item_id) DO UPDATE SET quantity_on_hand=excluded.quantity_on_hand,quantity_reserved=excluded.quantity_reserved,average_unit_cost_vnd=excluded.average_unit_cost_vnd,updated_at=now();
END $function$;
CREATE OR REPLACE FUNCTION public.market_catalog(p_warehouse uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'public'
AS $function$
 SELECT jsonb_build_object('ok',true,'warehouses',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'name',w.name,'location_id',w.location_id,'delivery_fee_vnd',w.delivery_fee_vnd,'reservation_minutes',w.reservation_minutes,'qr_enabled',l.id='e22788bd-4734-4b3a-911e-ba103d52617a'::uuid,'transfer_enabled',length(trim(coalesce(w.bank_transfer_details,'')))>0,'location',jsonb_build_object('name',l.name,'address',l.address,'city',l.city,'country',l.country,'latitude',l.latitude,'longitude',l.longitude,'delivery_zone',l.delivery_zone))) FROM public.market_warehouses w JOIN public.locations l ON l.id=w.location_id WHERE w.is_active AND w.sales_enabled AND l.is_active),'[]'),
 'categories',coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY sort_order) FROM public.categories c WHERE category_type='market' AND is_active),'[]'),
 'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('warehouse_id',o.warehouse_id,'variant_id',v.id,'price_vnd',o.price_vnd,'sale_mode',v.sale_mode,'measure',v.measure,'fixed_quantity',v.fixed_quantity,'storage_conditions',v.storage_conditions,'halal_evidence',CASE WHEN v.halal_verified AND length(trim(coalesce(v.halal_evidence,'')))>0 THEN 'verified' ELSE NULL END,'composition',v.composition,'product',jsonb_build_object('id',p.id,'category_id',p.category_id,'name_ru',p.name_ru,'name_en',p.name_en,'name_vi',p.name_vi,'description_ru',p.description_ru,'description_en',p.description_en,'description_vi',p.description_vi,'image_url',p.image_url,'weight_value',p.weight_value,'weight_unit',p.weight_unit),
 'available_quantity',least(public.market_shared_available(w.location_id,v.stock_item_id),coalesce((SELECT sum(b.raw_quantity-b.reserved_raw) FROM public.market_batches b WHERE b.warehouse_id=o.warehouse_id AND b.variant_id IN (SELECT id FROM public.market_product_variants WHERE stock_item_id=v.stock_item_id) AND b.status='available' AND (b.expires_on IS NULL OR b.expires_on>=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)),0)),
 'units',coalesce((SELECT jsonb_agg(jsonb_build_object('id',u.id,'quantity',u.quantity,'batch_number',b.batch_number,'expires_on',b.expires_on,'price_vnd',CASE WHEN v.sale_mode='individual_weight' THEN round(o.price_vnd::numeric*u.quantity/1000)::integer ELSE o.price_vnd END) ORDER BY b.expires_on NULLS LAST,u.id) FROM public.market_stock_units u JOIN public.market_batches b ON b.id=u.batch_id WHERE b.warehouse_id=o.warehouse_id AND u.variant_id=v.id AND (v.sale_mode<>'fixed_weight' OR u.quantity=v.fixed_quantity) AND u.status='available' AND b.status='available' AND (public.market_shared_available(w.location_id,v.stock_item_id) IS NULL OR u.quantity<=public.market_shared_available(w.location_id,v.stock_item_id)) AND (b.expires_on IS NULL OR b.expires_on>=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date)),'[]')))
 FROM public.market_offers o JOIN public.market_warehouses w ON w.id=o.warehouse_id JOIN public.market_product_variants v ON v.id=o.variant_id JOIN public.products p ON p.id=v.product_id
 WHERE (p_warehouse IS NULL OR o.warehouse_id=p_warehouse) AND w.is_active AND w.sales_enabled AND o.is_listed AND v.is_active AND p.is_active),'[]'));
$function$;
CREATE OR REPLACE FUNCTION public.market_quote(p_warehouse uuid, p_items jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
#variable_conflict use_column
DECLARE i jsonb; v public.market_product_variants; o public.market_offers; u public.market_stock_units; b public.market_batches;
 p public.products; result jsonb:='[]'; price_ integer; count_ integer; total_ bigint:=0; need_ bigint; available_ bigint;
BEGIN
 IF jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Choose 1..50 items'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.market_warehouses w JOIN public.locations l ON l.id=w.location_id WHERE w.id=p_warehouse AND w.is_active AND w.sales_enabled AND l.is_active) THEN RAISE EXCEPTION 'Store unavailable'; END IF;
 IF EXISTS(SELECT 1 FROM public.market_documents WHERE warehouse_id=p_warehouse AND kind='count' AND status='pending') THEN RAISE EXCEPTION 'Stocktake in progress; orders temporarily paused'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_items) a GROUP BY a->>'variant_id',coalesce(a->>'unit_id','') HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate cart line'; END IF;
 FOR i IN SELECT * FROM jsonb_array_elements(p_items) LOOP
  SELECT * INTO STRICT v FROM public.market_product_variants WHERE id=(i->>'variant_id')::uuid AND is_active;
  SELECT * INTO STRICT p FROM public.products WHERE id=v.product_id AND is_active;
  SELECT * INTO STRICT o FROM public.market_offers WHERE warehouse_id=p_warehouse AND variant_id=v.id AND is_listed;
  IF o.price_vnd IS NULL THEN RAISE EXCEPTION 'Price not set'; END IF;
  count_:=(i->>'count')::integer; IF count_ IS NULL OR count_ NOT BETWEEN 1 AND 99 THEN RAISE EXCEPTION 'Invalid quantity'; END IF;
  IF v.sale_mode IN ('individual_weight','fixed_weight') THEN
   SELECT * INTO STRICT u FROM public.market_stock_units WHERE id=(i->>'unit_id')::uuid AND variant_id IN (SELECT id FROM public.market_product_variants WHERE stock_item_id=v.stock_item_id) AND status='available';
   SELECT * INTO STRICT b FROM public.market_batches WHERE id=u.batch_id AND warehouse_id=p_warehouse AND status='available' AND (expires_on IS NULL OR expires_on>=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
   IF count_<>1 OR (v.sale_mode='fixed_weight' AND u.quantity<>v.fixed_quantity) THEN RAISE EXCEPTION 'Choose one exact package per line'; END IF;
   need_:=u.quantity;price_:=CASE WHEN v.sale_mode='individual_weight' THEN round(o.price_vnd::numeric*u.quantity/1000)::integer ELSE o.price_vnd END;
  ELSE
   IF nullif(i->>'unit_id','') IS NOT NULL THEN RAISE EXCEPTION 'Unexpected package'; END IF;
   need_:=coalesce(v.fixed_quantity,1)*count_;price_:=o.price_vnd;
   SELECT coalesce(sum(raw_quantity-reserved_raw),0) INTO available_ FROM public.market_batches WHERE variant_id IN (SELECT id FROM public.market_product_variants WHERE stock_item_id=v.stock_item_id) AND warehouse_id=p_warehouse AND status='available' AND (expires_on IS NULL OR expires_on>=(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date);
   IF available_<need_ THEN RAISE EXCEPTION 'Insufficient stock'; END IF;
  END IF;
  IF public.market_shared_available((SELECT location_id FROM public.market_warehouses WHERE id=p_warehouse),v.stock_item_id)<need_ THEN RAISE EXCEPTION 'Insufficient shared stock'; END IF;
  IF price_<=0 THEN RAISE EXCEPTION 'Invalid price'; END IF;
  total_:=total_+price_::bigint*count_;
  result:=result||jsonb_build_array(jsonb_build_object('variant_id',v.id,'unit_id',nullif(i->>'unit_id',''),'count',count_,'quantity',need_,'unit_price_vnd',price_,'name_ru',p.name_ru,'name_en',p.name_en,'name_vi',p.name_vi));
 END LOOP;
 IF total_>2000000000 THEN RAISE EXCEPTION 'Order total too large'; END IF;
 RETURN jsonb_build_object('ok',true,'items',result,'subtotal_vnd',total_);
END $function$
;